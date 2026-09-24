/**
 * pgvector similarity search (roadmap Section 8: "Vector search - pgvector -
 * RAG and semantic memory").
 *
 * The control plane owns every database query, including these (ADR 0005).
 * The runtime embeds a query and sends the vector here; this module turns it
 * into SQL and — critically — scopes it to the workspace. Retrieval is a read
 * path into tenant data, so the Section 10 boundary applies exactly as it does
 * to every other query.
 */
import { getDatabase, sql } from '@agent-os/database';
import {
  EMBEDDING_DIMENSION,
  type KnowledgeSearchResult,
  type MemoryKind,
  type MemorySearchResult,
} from '@agent-os/types';

/** Render a vector in the literal form pgvector parses. */
function toVectorLiteral(embedding: number[]): string {
  if (embedding.length !== EMBEDDING_DIMENSION) {
    throw new Error(
      `Embedding has ${embedding.length} dimensions but the column is vector(${EMBEDDING_DIMENSION}).`,
    );
  }
  return `[${embedding.join(',')}]`;
}

export interface KnowledgeSearchOptions {
  workspaceId: string;
  embedding: number[];
  limit: number;
  documentId?: string | null;
}

/**
 * Nearest chunks from a workspace's ready documents.
 *
 * `<=>` is pgvector's cosine distance (0 identical, 2 opposite), so similarity
 * is `1 - distance`. Only `ready` documents are searched: a failed or
 * half-ingested document would otherwise contribute partial content.
 */
export async function searchChunks(
  options: KnowledgeSearchOptions,
): Promise<KnowledgeSearchResult[]> {
  const embedding = toVectorLiteral(options.embedding);
  const db = getDatabase();

  const rows = await db.execute<{
    chunk_id: string;
    document_id: string;
    document_title: string;
    ordinal: number;
    content: string;
    similarity: number;
  }>(sql`
    SELECT
      c.id            AS chunk_id,
      c.document_id   AS document_id,
      d.title         AS document_title,
      c.ordinal       AS ordinal,
      c.content       AS content,
      1 - (c.embedding <=> ${embedding}::vector) AS similarity
    FROM chunks c
    JOIN documents d ON d.id = c.document_id
    WHERE c.workspace_id = ${options.workspaceId}
      AND d.status = 'ready'
      AND c.embedding IS NOT NULL
      ${options.documentId ? sql`AND c.document_id = ${options.documentId}` : sql``}
    ORDER BY c.embedding <=> ${embedding}::vector
    LIMIT ${options.limit}
  `);

  return rows.map((row) => ({
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    ordinal: row.ordinal,
    content: row.content,
    similarity: Number(row.similarity),
  }));
}

export interface MemorySearchOptions {
  workspaceId: string;
  embedding: number[];
  limit: number;
  agentId?: string | null;
  kind?: MemoryKind | null;
}

/**
 * Nearest memories.
 *
 * An agent sees its own memories plus workspace-wide ones (`agent_id IS
 * NULL`), so a fact learned by one agent can be shared deliberately without
 * every agent's private recollections leaking into every other agent's
 * context.
 */
export async function searchMemories(
  options: MemorySearchOptions,
): Promise<MemorySearchResult[]> {
  const embedding = toVectorLiteral(options.embedding);
  const db = getDatabase();

  const rows = await db.execute<{
    memory_id: string;
    kind: MemoryKind;
    content: string;
    similarity: number;
    created_at: Date;
  }>(sql`
    SELECT
      m.id      AS memory_id,
      m.kind    AS kind,
      m.content AS content,
      1 - (m.embedding <=> ${embedding}::vector) AS similarity,
      m.created_at AS created_at
    FROM memories m
    WHERE m.workspace_id = ${options.workspaceId}
      AND m.embedding IS NOT NULL
      ${options.agentId ? sql`AND (m.agent_id = ${options.agentId} OR m.agent_id IS NULL)` : sql``}
      ${options.kind ? sql`AND m.kind = ${options.kind}` : sql``}
    ORDER BY m.embedding <=> ${embedding}::vector
    LIMIT ${options.limit}
  `);

  // Recording a read is what makes access_count meaningful in the memory
  // explorer; it is deliberately not awaited on the retrieval path.
  if (rows.length > 0) {
    const ids = rows.map((row) => row.memory_id);
    void db
      .execute(
        sql`UPDATE memories
            SET access_count = access_count + 1, last_accessed_at = now()
            WHERE id = ANY(${ids}::uuid[])`,
      )
      .catch(() => undefined);
  }

  return rows.map((row) => ({
    memoryId: row.memory_id,
    kind: row.kind,
    content: row.content,
    similarity: Number(row.similarity),
    createdAt: new Date(row.created_at).toISOString(),
  }));
}
