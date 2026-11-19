/**
 * Document ingestion (roadmap Section 3, Phase 4).
 *
 *   upload -> extract & clean -> chunk -> embed -> pgvector
 *
 * Extraction and embedding happen in the Python runtime, which has the
 * libraries; this module orchestrates and does every database write, so the
 * API remains the only writer (ADR 0005).
 */
import { getServerEnv } from '@agent-os/config';
import { chunks, documents, eq, getDatabase } from '@agent-os/database';
import type { DocumentSourceType } from '@agent-os/types';

import { runtimeHeaders } from './agent-runtime-client.js';

interface RuntimeChunk {
  ordinal: number;
  content: string;
  tokenEstimate: number;
  embedding: number[];
}

interface RuntimeIngestResponse {
  sourceType: DocumentSourceType;
  textChars: number;
  metadata: Record<string, unknown>;
  chunks: RuntimeChunk[];
}

export class IngestError extends Error {
  /** True when retrying later could succeed (the backend was down). */
  readonly retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
    this.name = 'IngestError';
    this.retryable = retryable;
  }
}

async function runtimeIngest(
  file: Buffer,
  filename: string,
  mimeType: string,
): Promise<RuntimeIngestResponse> {
  const { AGENT_RUNTIME_URL } = getServerEnv();

  let response: Response;
  try {
    response = await fetch(`${AGENT_RUNTIME_URL}/ingest`, {
      method: 'POST',
      headers: runtimeHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        filename,
        mime_type: mimeType,
        content_base64: file.toString('base64'),
      }),
    });
  } catch (error) {
    throw new IngestError(
      `The agent runtime is unreachable: ${error instanceof Error ? error.message : error}`,
      true,
    );
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    let detail = body.slice(0, 300);
    try {
      detail = JSON.parse(body).detail ?? detail;
    } catch {
      // Not JSON; the raw body is the best message available.
    }

    // 422 is the document's fault and will fail the same way next time; 503
    // is the embedding backend being down, which is worth retrying.
    throw new IngestError(detail, response.status === 503);
  }

  return (await response.json()) as RuntimeIngestResponse;
}

export interface IngestOptions {
  workspaceId: string;
  userId: string;
  filename: string;
  mimeType: string;
  title?: string;
  file: Buffer;
}

/**
 * Ingest one uploaded file and return the document id.
 *
 * The `documents` row is created first, in `processing`, so a failure is
 * visible in the UI with its reason rather than vanishing. On success the row
 * flips to `ready`; only `ready` documents are searched.
 */
export async function ingestDocument(options: IngestOptions): Promise<string> {
  const db = getDatabase();

  const [document] = await db
    .insert(documents)
    .values({
      workspaceId: options.workspaceId,
      title: options.title?.trim() || options.filename,
      filename: options.filename,
      mimeType: options.mimeType,
      // Provisional: the runtime decides the real type during extraction.
      sourceType: 'txt',
      byteSize: options.file.byteLength,
      status: 'processing',
      createdBy: options.userId,
    })
    .returning({ id: documents.id });

  const documentId = document!.id;

  try {
    const result = await runtimeIngest(options.file, options.filename, options.mimeType);

    if (result.chunks.length === 0) {
      throw new IngestError('The document produced no chunks.');
    }

    // One transaction: a document marked `ready` with only half its chunks
    // written would silently return incomplete results forever.
    await db.transaction(async (tx) => {
      await tx.insert(chunks).values(
        result.chunks.map((chunk) => ({
          workspaceId: options.workspaceId,
          documentId,
          ordinal: chunk.ordinal,
          content: chunk.content,
          tokenEstimate: chunk.tokenEstimate,
          embedding: chunk.embedding,
        })),
      );

      await tx
        .update(documents)
        .set({
          status: 'ready',
          sourceType: result.sourceType,
          textChars: result.textChars,
          chunkCount: result.chunks.length,
          metadata: result.metadata,
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, documentId));
    });

    return documentId;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ingestion failed.';

    await db
      .update(documents)
      .set({ status: 'failed', error: message, updatedAt: new Date() })
      .where(eq(documents.id, documentId));

    throw error instanceof IngestError ? error : new IngestError(message);
  }
}

/** Embed arbitrary text through the runtime, so there is one implementation. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const { AGENT_RUNTIME_URL } = getServerEnv();

  const response = await fetch(`${AGENT_RUNTIME_URL}/embeddings`, {
    method: 'POST',
    headers: runtimeHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({ texts }),
  });

  if (!response.ok) {
    throw new IngestError(`Embedding failed (${response.status}).`, response.status === 503);
  }

  const payload = (await response.json()) as { embeddings: number[][] };
  return payload.embeddings;
}
