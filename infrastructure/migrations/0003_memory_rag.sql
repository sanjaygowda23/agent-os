-- agent-os :: 0003_memory_rag
--
-- Roadmap Section 10, Step 4 (Memory/RAG) slice:
--   documents - Uploaded knowledge documents
--   chunks    - RAG chunks and embeddings
--   memories  - Long-term memory records
--
-- Section 8 fixes pgvector as the vector store; Section 3 Phase 4 requires
-- chunking, embeddings, pgvector search, long-term memory and episodic memory
-- for previous task executions.
--
-- Embedding dimension is fixed at 768 (the common size for the local/free
-- models Section 13 targets, e.g. nomic-embed-text, all-mpnet-base-v2).
-- Changing it requires a migration - see decisions/0011.

BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- documents (Section 10) - Section 3 Phase 4 lists PDF, DOCX, TXT, Markdown
-- and CSV uploads.
-- ---------------------------------------------------------------------------
CREATE TABLE documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  title         text        NOT NULL,
  filename      text        NOT NULL,
  mime_type     text        NOT NULL DEFAULT '',
  -- Which extractor handled it.
  source_type   text        NOT NULL,
  byte_size     integer     NOT NULL DEFAULT 0,
  -- Ingestion is extract -> chunk -> embed; a failure must be visible rather
  -- than leaving a document that silently never matches anything.
  status        text        NOT NULL DEFAULT 'pending',
  error         text,
  text_chars    integer     NOT NULL DEFAULT 0,
  chunk_count   integer     NOT NULL DEFAULT 0,
  metadata      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_by    text        REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documents_status_check
    CHECK (status IN ('pending', 'processing', 'ready', 'failed')),
  CONSTRAINT documents_source_type_check
    CHECK (source_type IN ('pdf', 'docx', 'txt', 'markdown', 'csv'))
);

CREATE INDEX documents_workspace_id_idx ON documents (workspace_id);
CREATE INDEX documents_created_at_idx ON documents (workspace_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- chunks (Section 10) - "RAG chunks and embeddings"
-- ---------------------------------------------------------------------------
CREATE TABLE chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  document_id  uuid        NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  -- Position within the document, so retrieved context can be shown in order
  -- and neighbouring chunks fetched.
  ordinal      integer     NOT NULL,
  content      text        NOT NULL,
  token_estimate integer   NOT NULL DEFAULT 0,
  embedding    vector(768),
  metadata     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chunks_ordinal_unique UNIQUE (document_id, ordinal)
);

CREATE INDEX chunks_workspace_id_idx ON chunks (workspace_id);
CREATE INDEX chunks_document_id_idx ON chunks (document_id);

-- Approximate nearest-neighbour index for cosine distance.
--
-- ivfflat, not hnsw: it builds far faster and uses less memory, which suits
-- the free-tier Postgres in Section 13. It needs training data to be useful,
-- so it is only worth rebuilding once a workspace has real content; with few
-- rows Postgres will sequential-scan anyway, which is correct.
CREATE INDEX chunks_embedding_idx ON chunks
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- ---------------------------------------------------------------------------
-- memories (Section 10) - "Long-term memory records".
--
-- Section 3 Phase 4 asks for both long-term memory and "episodic memory for
-- previous task executions", so `kind` distinguishes them: semantic memories
-- are facts worth keeping, episodic memories are what happened on a run.
-- ---------------------------------------------------------------------------
CREATE TABLE memories (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- NULL means the memory belongs to the whole workspace rather than one agent.
  agent_id     uuid        REFERENCES agents (id) ON DELETE CASCADE,
  kind         text        NOT NULL DEFAULT 'semantic',
  content      text        NOT NULL,
  embedding    vector(768),
  -- The run an episodic memory records.
  source_run_id uuid       REFERENCES runs (id) ON DELETE SET NULL,
  importance   real        NOT NULL DEFAULT 0.5,
  metadata     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  access_count integer     NOT NULL DEFAULT 0,
  last_accessed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memories_kind_check CHECK (kind IN ('semantic', 'episodic')),
  CONSTRAINT memories_importance_check CHECK (importance >= 0 AND importance <= 1)
);

CREATE INDEX memories_workspace_id_idx ON memories (workspace_id);
CREATE INDEX memories_agent_id_idx ON memories (agent_id);
CREATE INDEX memories_kind_idx ON memories (workspace_id, kind);
CREATE INDEX memories_source_run_id_idx ON memories (source_run_id);

CREATE INDEX memories_embedding_idx ON memories
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

COMMIT;
