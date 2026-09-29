/**
 * The workspace file area, as a whole.
 *
 * Artifacts have their own rows and routes. Everything else an agent or a
 * person puts in the workspace - chat attachments under `uploads/`, files
 * written by `file_write`, browser screenshots - had no way out: the agent
 * could read them, the person who owned them could not even see them.
 *
 * These routes list, download and delete by workspace-relative path, the same
 * key the agent's file tools use, through the same storage seam, so they work
 * on the local and S3 backends alike.
 */
import { and, eq, getDatabase, workspaceMembers } from '@agent-os/database';
import type { FastifyPluginAsync } from 'fastify';
import { extname } from 'node:path';

import { requireUser } from '../auth/middleware.js';
import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import {
  ArtifactMissingError,
  deleteWorkspaceFile,
  InvalidStoragePathError,
  listWorkspaceFiles,
  readArtifact,
} from '../services/workspace-storage.js';

/**
 * Artifacts live here too, but they are deleted through their own route so
 * the row and the file go together. Deleting one by path would leave a row in
 * Files pointing at nothing.
 */
const ARTIFACT_DIR = 'artifacts/';

/** Enough to open the common cases inline; everything else downloads. */
const MIME_TYPES: Record<string, string> = {
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.html': 'text/plain; charset=utf-8',
};

const UUID = /^[0-9a-f-]{36}$/i;

function pathFrom(query: unknown): string {
  const path = (query as { path?: unknown })?.path;
  return typeof path === 'string' ? path.trim() : '';
}

/** A filename safe inside a quoted Content-Disposition value. */
function downloadName(path: string): string {
  const base = path.split('/').pop() || 'file';
  return base.replace(/["\\\r\n]/g, '_');
}

const fileRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/files', { preHandler: requireWorkspace }, async (request, reply) => {
    try {
      return await listWorkspaceFiles(request.workspace!.id);
    } catch (error) {
      request.log.error({ err: error }, 'file listing failed');
      return reply.status(502).send({
        error: {
          code: 'storage_unavailable',
          message: 'Storage could not be reached. Try again in a moment.',
        },
      });
    }
  });

  /**
   * Download by path.
   *
   * A plain navigation, so it cannot carry the workspace header; the
   * workspace comes in the query instead and membership is checked here, the
   * same way the artifact download does it. A non-member gets the same 404 as
   * a missing file.
   */
  app.get('/api/files/download', { preHandler: requireUser }, async (request, reply) => {
    const notFound = { error: { code: 'file_not_found', message: 'File not found.' } };
    const workspaceId = (request.query as { workspaceId?: string }).workspaceId ?? '';
    const path = pathFrom(request.query);

    if (!UUID.test(workspaceId) || !path) return reply.status(404).send(notFound);

    const [membership] = await getDatabase()
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, request.user!.id),
        ),
      )
      .limit(1);

    if (!membership) return reply.status(404).send(notFound);

    try {
      const body = await readArtifact(workspaceId, path);
      return reply
        .header(
          'content-type',
          MIME_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
        )
        .header('content-disposition', `attachment; filename="${downloadName(path)}"`)
        .send(body);
    } catch (error) {
      if (error instanceof ArtifactMissingError) return reply.status(404).send(notFound);
      // A bad path (`..`, absolute) is refused by the storage seam: the
      // caller's mistake, not ours.
      if (error instanceof InvalidStoragePathError) {
        return reply.status(400).send({ error: { code: 'invalid_path', message: error.message } });
      }
      request.log.error({ err: error }, 'file read failed');
      return reply.status(502).send({
        error: {
          code: 'storage_unavailable',
          message: 'Storage could not be reached. Try again in a moment.',
        },
      });
    }
  });

  app.delete('/api/files', { preHandler: requireRole('member') }, async (request, reply) => {
    const path = pathFrom(request.query);

    if (!path) {
      return reply
        .status(400)
        .send({ error: { code: 'invalid_path', message: 'Say which file to delete.' } });
    }

    // Case-insensitive: on a Windows disk `Artifacts/x.pdf` is the same file.
    const normalised = path
      .replace(/\\/g, '/')
      .replace(/^(\.\/)+/, '')
      .toLowerCase();
    if (normalised.startsWith(ARTIFACT_DIR)) {
      return reply.status(409).send({
        error: {
          code: 'artifact_file',
          message: 'This file belongs to an artifact. Delete the artifact instead.',
        },
      });
    }

    try {
      await deleteWorkspaceFile(request.workspace!.id, path);
      return reply.status(204).send();
    } catch (error) {
      if (error instanceof InvalidStoragePathError) {
        return reply.status(400).send({ error: { code: 'invalid_path', message: error.message } });
      }
      request.log.error({ err: error }, 'file delete failed');
      return reply.status(502).send({
        error: {
          code: 'storage_unavailable',
          message: 'Storage could not be reached. Try again in a moment.',
        },
      });
    }
  });
};

export default fileRoutes;
