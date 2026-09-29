/**
 * Knowledge documents and memories (roadmap Section 10: `documents`, `chunks`,
 * `memories`; Section 12 sidebar: Knowledge).
 */
import {
  agents,
  and,
  asc,
  chunks,
  desc,
  documents,
  eq,
  getDatabase,
  memories,
  sql,
} from '@agent-os/database';
import {
  createMemorySchema,
  MAX_UPLOAD_BYTES,
  memoryKindSchema,
  type Document,
} from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import { embedTexts, IngestError, ingestDocument } from '../services/document-ingest.js';

interface DocumentParams {
  documentId: string;
}

interface MemoryParams {
  memoryId: string;
}

const documentRoutes: FastifyPluginAsync = async (app) => {
  // -------------------------------------------------------------------------
  // documents
  // -------------------------------------------------------------------------

  app.get('/api/documents', { preHandler: requireWorkspace }, async (request) => {
    const rows = await getDatabase()
      .select()
      .from(documents)
      .where(eq(documents.workspaceId, request.workspace!.id))
      .orderBy(desc(documents.createdAt))
      .limit(200);

    return { documents: rows as Document[] };
  });

  /**
   * Upload a document (Section 3 Phase 4: PDF, DOCX, TXT, Markdown, CSV).
   *
   * Ingestion runs inline. It is slow for a large PDF, but background jobs are
   * Step 8 — and moving it to BullMQ then changes only this handler, because
   * the pipeline already lives in a service.
   */
  app.post('/api/documents', { preHandler: requireRole('member') }, async (request, reply) => {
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

    const title =
      typeof file.fields?.title === 'object' && 'value' in (file.fields.title as object)
        ? String((file.fields.title as { value: unknown }).value)
        : undefined;

    try {
      const documentId = await ingestDocument({
        workspaceId: request.workspace!.id,
        userId: request.user!.id,
        filename: file.filename,
        mimeType: file.mimetype,
        title,
        file: buffer,
      });

      const [created] = await getDatabase()
        .select()
        .from(documents)
        .where(eq(documents.id, documentId))
        .limit(1);

      return reply.status(201).send({ document: created });
    } catch (error) {
      if (error instanceof IngestError) {
        // The document row is already marked `failed` with this reason.
        return reply.status(error.retryable ? 503 : 422).send({
          error: {
            code: error.retryable ? 'ingest_unavailable' : 'ingest_failed',
            message: error.message,
          },
        });
      }

      request.log.error({ err: error }, 'document ingestion failed');
      return reply.status(500).send({
        error: { code: 'ingest_failed', message: 'Could not process the document.' },
      });
    }
  });

  /** A document and a preview of its chunks. */
  app.get<{ Params: DocumentParams }>(
    '/api/documents/:documentId',
    { preHandler: requireWorkspace },
    async (request, reply) => {
      const db = getDatabase();

      const [document] = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, request.params.documentId),
            eq(documents.workspaceId, request.workspace!.id),
          ),
        )
        .limit(1);

      if (!document) {
        return reply
          .status(404)
          .send({ error: { code: 'document_not_found', message: 'Document not found.' } });
      }

      // Embeddings are deliberately not selected: 768 floats per chunk would
      // dwarf the response and the UI has no use for them.
      const rows = await db
        .select({
          id: chunks.id,
          ordinal: chunks.ordinal,
          content: chunks.content,
          tokenEstimate: chunks.tokenEstimate,
        })
        .from(chunks)
        .where(eq(chunks.documentId, document.id))
        .orderBy(asc(chunks.ordinal))
        .limit(50);

      return { document, chunks: rows };
    },
  );

  app.delete<{ Params: DocumentParams }>(
    '/api/documents/:documentId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      // chunks cascade with the document.
      const [deleted] = await getDatabase()
        .delete(documents)
        .where(
          and(
            eq(documents.id, request.params.documentId),
            eq(documents.workspaceId, request.workspace!.id),
          ),
        )
        .returning({ id: documents.id });

      // Nothing matched: not in this workspace, or already gone. A 204 would
      // report a delete that did not happen.
      if (!deleted) {
        return reply
          .status(404)
          .send({ error: { code: 'document_not_found', message: 'Document not found.' } });
      }

      return reply.status(204).send();
    },
  );

  // -------------------------------------------------------------------------
  // memories - the Section 12 memory explorer
  // -------------------------------------------------------------------------

  app.get('/api/memories', { preHandler: requireWorkspace }, async (request) => {
    const query = request.query as { agentId?: string; kind?: string } | undefined;
    const kind = memoryKindSchema.safeParse(query?.kind);

    const conditions = [eq(memories.workspaceId, request.workspace!.id)];
    if (query?.agentId) conditions.push(eq(memories.agentId, query.agentId));
    if (kind.success) conditions.push(eq(memories.kind, kind.data));

    const rows = await getDatabase()
      .select({
        id: memories.id,
        workspaceId: memories.workspaceId,
        agentId: memories.agentId,
        kind: memories.kind,
        content: memories.content,
        sourceRunId: memories.sourceRunId,
        importance: memories.importance,
        metadata: memories.metadata,
        accessCount: memories.accessCount,
        lastAccessedAt: memories.lastAccessedAt,
        createdAt: memories.createdAt,
      })
      .from(memories)
      .where(and(...conditions))
      .orderBy(desc(memories.createdAt))
      .limit(200);

    return { memories: rows };
  });

  /** Record a memory by hand, without going through an agent. */
  app.post('/api/memories', { preHandler: requireRole('member') }, async (request, reply) => {
    const parsed = createMemorySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid memory payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    // The agent must be this workspace's. The id is a foreign key, so the
    // database accepted any agent at all - including another tenant's - and
    // the memory then pointed across the boundary. Checked before embedding,
    // so a refused request costs no embedding call.
    if (parsed.data.agentId) {
      const [agent] = await getDatabase()
        .select({ id: agents.id })
        .from(agents)
        .where(
          and(eq(agents.id, parsed.data.agentId), eq(agents.workspaceId, request.workspace!.id)),
        )
        .limit(1);

      if (!agent) {
        return reply
          .status(404)
          .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
      }
    }

    let embedding: number[] | undefined;
    try {
      [embedding] = await embedTexts([parsed.data.content]);
    } catch (error) {
      return reply.status(503).send({
        error: {
          code: 'embedding_unavailable',
          message: error instanceof Error ? error.message : 'Could not embed the memory.',
        },
      });
    }

    // An empty response would otherwise store a memory with no vector, which
    // is a memory that can never be retrieved.
    if (!embedding) {
      return reply.status(503).send({
        error: {
          code: 'embedding_unavailable',
          message: 'The embedding service returned nothing.',
        },
      });
    }

    const [created] = await getDatabase()
      .insert(memories)
      .values({
        workspaceId: request.workspace!.id,
        agentId: parsed.data.agentId,
        kind: parsed.data.kind,
        content: parsed.data.content,
        embedding,
        importance: parsed.data.importance,
      })
      .returning({ id: memories.id });

    return reply.status(201).send({ memoryId: created!.id });
  });

  app.delete<{ Params: MemoryParams }>(
    '/api/memories/:memoryId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const [deleted] = await getDatabase()
        .delete(memories)
        .where(
          and(
            eq(memories.id, request.params.memoryId),
            eq(memories.workspaceId, request.workspace!.id),
          ),
        )
        .returning({ id: memories.id });

      if (!deleted) {
        return reply
          .status(404)
          .send({ error: { code: 'memory_not_found', message: 'Memory not found.' } });
      }

      return reply.status(204).send();
    },
  );

  /** Counts for the Knowledge page header. */
  app.get('/api/knowledge/stats', { preHandler: requireWorkspace }, async (request) => {
    const db = getDatabase();
    const workspaceId = request.workspace!.id;

    const [stats] = await db.execute<{
      documents: number;
      ready: number;
      chunks: number;
      memories: number;
    }>(sql`
      SELECT
        (SELECT count(*) FROM documents WHERE workspace_id = ${workspaceId}) AS documents,
        (SELECT count(*) FROM documents WHERE workspace_id = ${workspaceId} AND status = 'ready') AS ready,
        (SELECT count(*) FROM chunks    WHERE workspace_id = ${workspaceId}) AS chunks,
        (SELECT count(*) FROM memories  WHERE workspace_id = ${workspaceId}) AS memories
    `);

    return {
      documents: Number(stats?.documents ?? 0),
      ready: Number(stats?.ready ?? 0),
      chunks: Number(stats?.chunks ?? 0),
      memories: Number(stats?.memories ?? 0),
    };
  });
};

export default documentRoutes;
