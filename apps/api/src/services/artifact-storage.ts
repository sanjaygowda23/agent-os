/**
 * Reading an artifact's bytes back.
 *
 * Artifacts live in the per-workspace file sandbox the runtime writes to
 * (ADR 0007). Section 8 names Cloudflare R2 for object storage; until that is
 * wired, "storage" is that directory, and this module is the one place the
 * API touches it.
 */
import { getServerEnv, REPO_ROOT } from '@agent-os/config';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';

/**
 * Mirrors the runtime's sandbox root.
 *
 * A relative TOOLS_DATA_DIR is resolved against the repository root, not the
 * cwd: this process starts in `apps/api` and the runtime in
 * `services/agent-runtime`, so resolving against the cwd would have them
 * writing and reading different directories.
 */
function workspaceRoot(workspaceId: string): string {
  const configured = process.env.TOOLS_DATA_DIR ?? '.data/workspaces';
  const base = isAbsolute(configured) ? configured : resolve(REPO_ROOT, configured);
  // Guard the segment itself: a crafted workspace id must not traverse.
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) {
    throw new Error('Invalid workspace id.');
  }
  return resolve(base, workspaceId);
}

/**
 * Read a stored artifact.
 *
 * The path came from the database, but it is still re-checked for containment
 * — a stored path is only as trustworthy as whatever wrote it, and this
 * function reads from disk.
 */
export async function readArtifact(workspaceId: string, storagePath: string): Promise<Buffer> {
  void getServerEnv();

  const root = workspaceRoot(workspaceId);
  const target = resolve(root, storagePath);

  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error('Artifact path escapes the workspace.');
  }

  return readFile(target);
}
