/**
 * Attaching a file to a chat.
 *
 * The file goes straight into the workspace's file area under `uploads/`,
 * which is the same namespace the agent's `file_read`, `file_list`,
 * `file_search` and `data_process` tools already work in. So there is no new
 * concept for the model to learn and no new plumbing between the API and the
 * runtime: an attachment is just a file that happens to have arrived over
 * HTTP instead of being written by a tool.
 *
 * Deliberately not knowledge ingestion. `POST /api/documents` chunks and
 * embeds a file so it can be retrieved semantically across every run; this
 * drops a file somewhere the agent can open it, right now, in this
 * conversation. Different jobs, and conflating them would make every casual
 * attachment cost an embedding pass.
 */
import { MAX_UPLOAD_BYTES } from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';
import { extname } from 'node:path';

import { requireRole } from '../plugins/workspace-scope.js';
import { fileExists, writeWorkspaceFile } from '../services/workspace-storage.js';

/** Where attachments land inside the workspace file area. */
const UPLOAD_DIR = 'uploads';

/** How many suffixed names to try before giving up on a unique one. */
const MAX_NAME_ATTEMPTS = 50;

/**
 * Make a filename safe to use as a storage key.
 *
 * Restrictive rather than clever: anything outside the allowed set becomes a
 * hyphen. The result is still recognisably the user's filename, which matters
 * because the model will see this path and may well say it out loud.
 */
function safeFilename(raw: string): string {
  // Only the basename — a browser can send a relative path in some cases,
  // and the directory part is never wanted.
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.\s]+|[-\s]+$/g, '')
    .slice(0, 120);

  return cleaned || 'attachment';
}

/**
 * A key nothing is using yet.
 *
 * Two people attaching `report.csv` should end up with two files, not one
 * silently overwriting the other — the first upload may already be part of a
 * finished conversation someone can still read back.
 */
async function uniqueKey(workspaceId: string, filename: string): Promise<string> {
  const extension = extname(filename);
  const stem = extension ? filename.slice(0, -extension.length) : filename;

  for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt += 1) {
    const candidate =
      attempt === 0
        ? `${UPLOAD_DIR}/${filename}`
        : `${UPLOAD_DIR}/${stem} (${attempt})${extension}`;

    if (!(await fileExists(workspaceId, candidate))) return candidate;
  }

  // Fifty collisions means something is wrong with the naming, not with this
  // upload. A timestamp always terminates.
  return `${UPLOAD_DIR}/${stem} (${Date.now()})${extension}`;
}

const uploadRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Attach a file to the workspace file area.
   *
   * Returns the workspace-relative path. The client puts that path in the
   * message it sends, so the agent knows what to open.
   */
  app.post('/api/uploads', { preHandler: requireRole('member') }, async (request, reply) => {
    const file = await request.file({ limits: { fileSize: MAX_UPLOAD_BYTES } });

    if (!file) {
      return reply.status(400).send({
        error: { code: 'no_file', message: 'Attach a file to upload.' },
      });
    }

    const buffer = await file.toBuffer().catch(() => null);

    if (!buffer) {
      return reply.status(413).send({
        error: {
          code: 'file_too_large',
          message: `Files must be under ${Math.floor(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`,
        },
      });
    }

    const name = safeFilename(file.filename ?? '');
    const key = await uniqueKey(request.workspace!.id, name);

    try {
      const written = await writeWorkspaceFile(
        request.workspace!.id,
        key,
        buffer,
        file.mimetype,
      );

      return reply.status(201).send({
        upload: {
          path: written.path,
          name,
          bytes: written.bytes,
          mimeType: file.mimetype || 'application/octet-stream',
        },
      });
    } catch (error) {
      request.log.error({ err: error }, 'upload failed');
      return reply.status(502).send({
        error: {
          code: 'upload_failed',
          message: 'Storage could not be reached. Try again in a moment.',
        },
      });
    }
  });
};

export default uploadRoutes;
