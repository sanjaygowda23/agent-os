-- agent-os :: 0008_embedding_dim_1024
--
-- Widen the embedding columns from vector(768) to vector(1024).
--
-- Section 13 calls for a "local/free embedding model", and 768 was chosen for
-- the open models that serve that (nomic-embed-text, bge-base). Moving to
-- Voyage means moving to its native width: voyage-3.5 emits 256, 512, 1024 or
-- 2048, and 768 is not among them.
--
-- docs/decisions/0011-embedding-provider.md called this out as the cost of
-- changing model: the dimension is a schema contract, so changing it is a
-- migration rather than a config change.
--
-- **Existing embeddings cannot be converted.** A 768-dimension vector is not a
-- truncated 1024-dimension one; it is a different model's output entirely. So
-- they are cleared rather than cast, and the documents that produced them are
-- marked for re-ingestion so their absence is visible in the UI instead of
-- silently returning nothing.

BEGIN;

-- ---------------------------------------------------------------------------
-- chunks
-- ---------------------------------------------------------------------------

-- The ivfflat index is built for a specific width and must go first.
DROP INDEX IF EXISTS chunks_embedding_idx;

ALTER TABLE chunks ALTER COLUMN embedding TYPE vector(1024) USING NULL;

CREATE INDEX chunks_embedding_idx ON chunks
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- A ready document whose chunks have no vectors would match nothing while
-- still looking healthy. Say what happened instead.
UPDATE documents
SET status = 'failed',
    error = 'Re-upload required: the embedding model changed, so the stored vectors no longer apply.',
    updated_at = now()
WHERE status = 'ready';

-- ---------------------------------------------------------------------------
-- memories
-- ---------------------------------------------------------------------------

DROP INDEX IF EXISTS memories_embedding_idx;

ALTER TABLE memories ALTER COLUMN embedding TYPE vector(1024) USING NULL;

CREATE INDEX memories_embedding_idx ON memories
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Memories with no vector are simply never retrieved (both search paths filter
-- on `embedding IS NOT NULL`), so they are left in place rather than deleted:
-- the text is still worth having, and a re-embed job can restore them.

COMMIT;
