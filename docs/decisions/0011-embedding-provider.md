# 0011 — OpenAI-compatible embeddings, fixed at 768 dimensions

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 4 (Memory/RAG)

## Context

Section 3 Phase 4 requires embeddings; Section 13 specifies a "local/free embedding model". pgvector columns need a fixed dimension at migration time, so the choice of model constrains the schema.

## Decision

`EmbeddingProvider` is an ABC, mirroring the LLM provider abstraction in Section 8.

- **`OpenAICompatibleEmbeddings`** (default) POSTs to `{EMBEDDING_BASE_URL}/embeddings` in the OpenAI format. Ollama, LM Studio, text-embeddings-inference and the hosted providers all speak it, so "local and free" and "hosted" differ only by env.
- **`HashingEmbeddings`** is a deterministic, **non-semantic** stand-in so the pipeline and tests run with no model server. It is never selected implicitly — `EMBEDDING_PROVIDER=hashing` must name it, and the runtime logs a warning.

Default: `nomic-embed-text` via Ollama at `http://localhost:11434/v1`, which is 768-dimensional and genuinely free.

The column is `vector(768)`. Vectors are normalised to unit length on the way in, so cosine distance is a dot product.

## Why 768

It is the dimension of the strong open models (`nomic-embed-text`, `all-mpnet-base-v2`, `bge-base`), so the Section 13 "local/free" path works with no migration. It is also half the storage and index size of 1536, which matters on a free-tier Postgres.

## Consequences

- **Changing the model usually means a migration.** A 1536-dimensional model against a `vector(768)` column fails; the provider checks the returned length and raises a message naming both numbers and the fix, rather than letting a truncated or rejected vector through.
- Existing embeddings would need regenerating after such a change — there is no re-embed job yet. Step 8's background jobs are the natural home for one.
- `HashingEmbeddings` makes retrieval tests hermetic, but a deployment left on it will retrieve nonsense. Hence the warning, and `embeddingProvider` being reported on `/health`.
