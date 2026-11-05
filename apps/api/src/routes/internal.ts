/**
 * Internal retrieval endpoints, called by the agent runtime.
 *
 * The runtime holds no database connection (ADR 0005). When `knowledge_search`
 * or `memory_save` runs, the runtime embeds locally and calls back here, and
 * the control plane does the SQL — so there is still exactly one writer and
 * one place where the Section 10 tenant boundary is enforced.
 *
 * These routes carry **no user session**. They are authorised by a shared
 * secret, are not mounted under /api, and must never be exposed publicly.
 * See docs/decisions/0010-retrieval-callback.md.
 */
import { getServerEnv } from '@agent-os/config';
import { artifacts, getDatabase, memories } from '@agent-os/database';
import {
  INTERNAL_TOKEN_HEADER,
  internalArtifactSchema,
  internalMemorySearchSchema,
  internalMemoryWriteSchema,
  internalSearchSchema,
} from '@agent-os/types';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';

import { searchChunks, searchMemories } from '../services/vector-search.js';

/** Constant-time compare, so the token cannot be recovered by timing. */
function tokensMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function requireInternalToken(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const expected = getServerEnv().INTERNAL_API_TOKEN;

  // An unset token would otherwise make every request authorised.
  if (!expected) {
    request.log.error('INTERNAL_API_TOKEN is not set; refusing internal requests');
    await reply.status(503).send({
      error: {
        code: 'internal_auth_unconfigured',
        message: 'Internal endpoints are disabled because INTERNAL_API_TOKEN is not set.',
      },
    });
    return;
  }

  const header = request.headers[INTERNAL_TOKEN_HEADER];
  const provided = Array.isArray(header) ? header[0] : header;

  if (!provided || !tokensMatch(provided, expected)) {
    await reply.status(401).send({
      error: { code: 'unauthorised', message: 'Invalid internal token.' },
    });
  }
}

const internalRoutes: FastifyPluginAsync = async (app) => {
  /** Nearest chunks — backs the `knowledge_search` tool. */
  app.post(
    '/internal/search/chunks',
    { preHandler: requireInternalToken },
    async (request, reply) => {
      const parsed = internalSearchSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid search payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const results = await searchChunks({
        workspaceId: parsed.data.workspaceId,
        embedding: parsed.data.embedding,
        limit: parsed.data.limit,
        documentId: parsed.data.documentId,
      });

      return { results };
    },
  );

  /** Nearest memories — backs context injection and memory recall. */
  app.post(
    '/internal/search/memories',
    { preHandler: requireInternalToken },
    async (request, reply) => {
      const parsed = internalMemorySearchSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid search payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const results = await searchMemories({
        workspaceId: parsed.data.workspaceId,
        embedding: parsed.data.embedding,
        limit: parsed.data.limit,
        agentId: parsed.data.agentId,
        kind: parsed.data.kind,
      });

      return { results };
    },
  );

  /** Persist a memory — backs the `memory_save` tool. */
  app.post('/internal/memories', { preHandler: requireInternalToken }, async (request, reply) => {
    const parsed = internalMemoryWriteSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid memory payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    const [created] = await getDatabase()
      .insert(memories)
      .values({
        workspaceId: parsed.data.workspaceId,
        agentId: parsed.data.agentId ?? null,
        kind: parsed.data.kind,
        content: parsed.data.content,
        embedding: parsed.data.embedding,
        importance: parsed.data.importance,
        sourceRunId: parsed.data.sourceRunId ?? null,
      })
      .returning({ id: memories.id });

    return reply.status(201).send({ memoryId: created!.id });
  });

  /**
   * Register a generated artifact (Section 10: `artifacts`).
   *
   * The runtime has already written the file into the workspace sandbox; this
   * records it so it survives the conversation and can be downloaded.
   */
  app.post('/internal/artifacts', { preHandler: requireInternalToken }, async (request, reply) => {
    const parsed = internalArtifactSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid artifact payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    // A sub-agent's run id is 'parent:agent:iteration:task', which is not a row in
    // `runs`; the artifact is attributed to the parent run instead.
    const runId = parsed.data.runId ?? null;

    const [created] = await getDatabase()
      .insert(artifacts)
      .values({
        workspaceId: parsed.data.workspaceId,
        runId,
        name: parsed.data.name,
        kind: parsed.data.kind,
        mimeType: parsed.data.mimeType,
        storagePath: parsed.data.storagePath,
        byteSize: parsed.data.byteSize,
      })
      .returning({ id: artifacts.id });

    return reply.status(201).send({ artifactId: created!.id });
  });
};

export default internalRoutes;
