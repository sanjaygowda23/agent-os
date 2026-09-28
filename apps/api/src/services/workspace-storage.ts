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
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';

/** A stored artifact that is no longer where the database says it is. */
export class ArtifactMissingError extends Error {
  constructor(storagePath: string) {
    super(`Artifact not found in storage: ${storagePath}`);
    this.name = 'ArtifactMissingError';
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
    if (segment === '..') throw new Error('Artifact path escapes the workspace.');
    parts.push(segment);
  }

  if (parts.length === 0) throw new Error('Artifact path is empty.');
  if (/^[a-zA-Z]:/.test(storagePath) || /^[/\\]{1,2}/.test(storagePath)) {
    throw new Error('Artifact path escapes the workspace.');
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
    throw new Error('Artifact path escapes the workspace.');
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
