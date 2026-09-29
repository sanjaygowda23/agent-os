/**
 * The API's half of workspace file storage.
 *
 * The runtime writes through `services/agent-runtime/tools/storage.py`, which
 * stores files either in the per-workspace file sandbox (ADR 0007) or in an
 * S3-compatible bucket. This module reads and writes the same place, by the
 * same rules, and is the one point in the API that touches storage.
 *
 * Two things arrive here: artifacts a run produced, read back for download,
 * and files a person attached in chat, written so the agent's `file_read`
 * can pick them up. Both are workspace-relative keys in the same namespace,
 * which is the point — an upload is a file in the workspace, not a separate
 * kind of thing.
 *
 * `storagePath` in the database is a workspace-relative key either way — the
 * runtime deliberately records the key, not a filesystem path — so switching
 * STORAGE_BACKEND does not invalidate rows that are already there, as long as
 * the files themselves are moved across.
 */
import { getServerEnv, REPO_ROOT } from '@agent-os/config';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

/** A stored artifact that is no longer where the database says it is. */
export class ArtifactMissingError extends Error {
  constructor(storagePath: string) {
    super(`Artifact not found in storage: ${storagePath}`);
    this.name = 'ArtifactMissingError';
  }
}

/** A path that is empty, absolute, or climbs out of the workspace. */
export class InvalidStoragePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidStoragePathError';
  }
}

/**
 * Validate a workspace-relative key.
 *
 * Mirrors `normalise_key` in the runtime. The path came from the database,
 * but it is still checked: a stored path is only as trustworthy as whatever
 * wrote it, and on the S3 backend there is no second containment check after
 * resolution — the key is sent as given, and `ws-1/../ws-2/secret` is a key a
 * bucket will happily serve.
 */
function normaliseKey(storagePath: string): string {
  const segments = storagePath.trim().replace(/\\/g, '/').split('/');
  const parts: string[] = [];

  for (const segment of segments) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') throw new InvalidStoragePathError('Path escapes the workspace.');
    parts.push(segment);
  }

  if (parts.length === 0) throw new InvalidStoragePathError('Path is empty.');
  if (/^[a-zA-Z]:/.test(storagePath) || /^[/\\]{1,2}/.test(storagePath)) {
    throw new InvalidStoragePathError('Path escapes the workspace.');
  }

  return parts.join('/');
}

function assertWorkspaceId(workspaceId: string): string {
  // Guard the segment itself: a crafted workspace id must not traverse.
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) {
    throw new Error('Invalid workspace id.');
  }
  return workspaceId;
}

/**
 * Mirrors the runtime's sandbox root.
 *
 * A relative TOOLS_DATA_DIR is resolved against the repository root, not the
 * cwd: this process starts in `apps/api` and the runtime in
 * `services/agent-runtime`, so resolving against the cwd would have them
 * writing and reading different directories.
 */
function workspaceRoot(workspaceId: string): string {
  const configured = getServerEnv().TOOLS_DATA_DIR;
  const base = isAbsolute(configured) ? configured : resolve(REPO_ROOT, configured);
  return resolve(base, assertWorkspaceId(workspaceId));
}

let client: S3Client | undefined;

/**
 * The bucket client, built once.
 *
 * Lazily, so a `local` deployment never constructs one — and so a
 * misconfigured bucket surfaces on the first download rather than at import
 * time, where it would take the whole API down with it.
 */
function s3(): S3Client {
  const env = getServerEnv();

  client ??= new S3Client({
    endpoint: env.S3_ENDPOINT || undefined,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  });

  return client;
}

/** Test helper: drop the cached client so new settings take effect. */
export function resetStorageClient(): void {
  client = undefined;
}

function isMissing(error: unknown): boolean {
  const name = (error as { name?: string })?.name;
  const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
  return name === 'NoSuchKey' || name === 'NotFound' || status === 404;
}

/**
 * Read a stored artifact.
 *
 * Throws `ArtifactMissingError` when the row exists but the bytes do not,
 * which is a different problem from a bad path and deserves a different
 * status code at the route.
 */
function bucketKey(workspaceId: string, key: string): string {
  const prefix = getServerEnv().S3_PREFIX.replace(/^\/+|\/+$/g, '');
  return [prefix, assertWorkspaceId(workspaceId), key].filter(Boolean).join('/');
}

/**
 * The local path for a key, re-checked after resolution.
 *
 * A symlink inside the sandbox could still point out of it, and the string
 * rules in `normaliseKey` cannot see that.
 */
function localPath(workspaceId: string, key: string): string {
  const root = workspaceRoot(workspaceId);
  const target = resolve(root, key);

  if (target !== root && !target.startsWith(root + sep)) {
    throw new InvalidStoragePathError('Path escapes the workspace.');
  }

  return target;
}

export async function readArtifact(workspaceId: string, storagePath: string): Promise<Buffer> {
  const env = getServerEnv();
  const key = normaliseKey(storagePath);

  if (env.STORAGE_BACKEND === 's3') {
    try {
      const response = await s3().send(
        new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: bucketKey(workspaceId, key) }),
      );
      const bytes = await response.Body?.transformToByteArray();
      if (!bytes) throw new ArtifactMissingError(storagePath);
      return Buffer.from(bytes);
    } catch (error) {
      if (isMissing(error)) throw new ArtifactMissingError(storagePath);
      throw error;
    }
  }

  try {
    return await readFile(localPath(workspaceId, key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ArtifactMissingError(storagePath);
    }
    throw error;
  }
}

/** Whether a key already holds a file. Used to avoid clobbering on upload. */
export async function fileExists(workspaceId: string, storagePath: string): Promise<boolean> {
  const env = getServerEnv();
  const key = normaliseKey(storagePath);

  if (env.STORAGE_BACKEND === 's3') {
    try {
      await s3().send(
        new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: bucketKey(workspaceId, key) }),
      );
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  try {
    return (await stat(localPath(workspaceId, key))).isFile();
  } catch {
    return false;
  }
}

/**
 * Write a file into the workspace's file area.
 *
 * The key this returns is the same shape the runtime's file tools take, so
 * an agent can reach an uploaded file with `file_read` and nothing has to
 * know it arrived over HTTP rather than being written by a tool.
 */
export async function writeWorkspaceFile(
  workspaceId: string,
  storagePath: string,
  body: Buffer,
  mimeType?: string,
): Promise<{ path: string; bytes: number }> {
  const env = getServerEnv();
  const key = normaliseKey(storagePath);

  if (env.STORAGE_BACKEND === 's3') {
    await s3().send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: bucketKey(workspaceId, key),
        Body: body,
        ContentLength: body.byteLength,
        ContentType: mimeType,
      }),
    );
    return { path: key, bytes: body.byteLength };
  }

  const target = localPath(workspaceId, key);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, body);

  return { path: key, bytes: body.byteLength };
}

/** One file in a workspace's file area. */
export interface WorkspaceFile {
  /** Workspace-relative, the same key the agent's file tools use. */
  path: string;
  bytes: number;
  modifiedAt: string | null;
}

/**
 * Every file in a workspace, capped at `limit`.
 *
 * On S3 a "directory" is only a key prefix, so both backends report flat keys
 * and leave grouping to whoever displays them. `truncated` says the cap was
 * hit, so a caller never mistakes a partial list for the whole thing.
 */
export async function listWorkspaceFiles(
  workspaceId: string,
  limit = 1000,
): Promise<{ files: WorkspaceFile[]; truncated: boolean }> {
  const env = getServerEnv();
  const files: WorkspaceFile[] = [];

  if (env.STORAGE_BACKEND === 's3') {
    // `<S3_PREFIX>/<workspace>/`, stripped from each key to give the path.
    const prefix = `${bucketKey(workspaceId, '')}/`;
    let token: string | undefined;

    do {
      const page = await s3().send(
        new ListObjectsV2Command({
          Bucket: env.S3_BUCKET,
          Prefix: prefix,
          ContinuationToken: token,
          MaxKeys: Math.min(1000, limit + 1 - files.length),
        }),
      );

      for (const item of page.Contents ?? []) {
        if (!item.Key || item.Key.endsWith('/')) continue;
        files.push({
          path: item.Key.slice(prefix.length),
          bytes: item.Size ?? 0,
          modifiedAt: item.LastModified?.toISOString() ?? null,
        });
      }

      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token && files.length <= limit);
  } else {
    const root = workspaceRoot(workspaceId);
    const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        // A workspace nothing has written to yet has no directory at all.
        if (error.code === 'ENOENT') return [];
        throw error;
      },
    );

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = resolve(entry.parentPath ?? root, entry.name);
      const info = await stat(full);
      files.push({
        path: relative(root, full).split(sep).join('/'),
        bytes: info.size,
        modifiedAt: info.mtime.toISOString(),
      });
      if (files.length > limit) break;
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files: files.slice(0, limit), truncated: files.length > limit };
}

/**
 * Remove one file. Deleting something already gone is not an error: the
 * caller wanted it absent, and it is.
 */
export async function deleteWorkspaceFile(workspaceId: string, storagePath: string): Promise<void> {
  const env = getServerEnv();
  const key = normaliseKey(storagePath);

  if (env.STORAGE_BACKEND === 's3') {
    await s3().send(
      new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: bucketKey(workspaceId, key) }),
    );
    return;
  }

  await rm(localPath(workspaceId, key), { force: true });
}

/**
 * Remove every file a workspace has, on either backend.
 *
 * Called when the workspace itself is deleted. The rows cascade in Postgres,
 * but storage has no foreign keys: without this, a deleted workspace's
 * uploads and artifacts stayed on disk or in the bucket indefinitely - on S3,
 * as storage still being paid for.
 *
 * Returns how many files went, for the log.
 */
export async function deleteAllWorkspaceFiles(workspaceId: string): Promise<number> {
  const env = getServerEnv();

  if (env.STORAGE_BACKEND === 's3') {
    const prefix = `${bucketKey(workspaceId, '')}/`;
    let removed = 0;
    let token: string | undefined;

    do {
      const page = await s3().send(
        new ListObjectsV2Command({
          Bucket: env.S3_BUCKET,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );
      const keys = (page.Contents ?? []).flatMap((item) => (item.Key ? [{ Key: item.Key }] : []));

      // One request per page of up to 1000, rather than one per file.
      if (keys.length > 0) {
        await s3().send(
          new DeleteObjectsCommand({
            Bucket: env.S3_BUCKET,
            Delete: { Objects: keys, Quiet: true },
          }),
        );
        removed += keys.length;
      }

      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);

    return removed;
  }

  const root = workspaceRoot(workspaceId);
  const { files } = await listWorkspaceFiles(workspaceId, Number.MAX_SAFE_INTEGER);
  await rm(root, { recursive: true, force: true });
  return files.length;
}
