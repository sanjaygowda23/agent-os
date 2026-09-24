-- agent-os :: 0002_agents_runs
--
-- Roadmap Section 10, Step 2 (Agent runtime) slice:
--   agents         - Agent configuration
--   agent_tools    - Tool assignments and permissions
--   conversations  - Conversation sessions
--   messages       - Chat messages and tool messages
--   runs           - Agent executions
--   run_events     - Detailed execution timeline
--
-- Every table carries workspace_id: Section 10 makes workspaces the
-- multi-tenant boundary, and Section 15 lists multi-tenancy as a design point.
--
-- user ids are text (Better Auth) - see decisions/0004.

BEGIN;

-- ---------------------------------------------------------------------------
-- agents (Section 10) - system prompt and model configuration (Phase 1)
-- ---------------------------------------------------------------------------
CREATE TABLE agents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name           text        NOT NULL,
  description    text        NOT NULL DEFAULT '',
  system_prompt  text        NOT NULL DEFAULT '',
  model          text        NOT NULL,
  temperature    real        NOT NULL DEFAULT 0.7,
  max_tokens     integer,
  -- Bounds the Section 5 loop so a tool-calling agent cannot spin forever.
  max_iterations integer     NOT NULL DEFAULT 10,
  created_by     text        REFERENCES users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agents_temperature_check CHECK (temperature >= 0 AND temperature <= 2),
  CONSTRAINT agents_max_iterations_check CHECK (max_iterations BETWEEN 1 AND 50),
  CONSTRAINT agents_name_unique UNIQUE (workspace_id, name)
);

CREATE INDEX agents_workspace_id_idx ON agents (workspace_id);

-- ---------------------------------------------------------------------------
-- agent_tools (Section 10) - the Section 4 per-tool policy:
-- permissions, timeout and retry policy. Tool implementations land in Step 3.
-- ---------------------------------------------------------------------------
CREATE TABLE agent_tools (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  agent_id     uuid        NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  tool_name    text        NOT NULL,
  enabled      boolean     NOT NULL DEFAULT true,
  -- Section 7: read vs. destructive/write, and whether approval is required.
  permissions  jsonb       NOT NULL DEFAULT '{"mode":"read","requiresApproval":false}'::jsonb,
  timeout_ms   integer     NOT NULL DEFAULT 30000,
  retry_policy jsonb       NOT NULL DEFAULT '{"maxAttempts":1,"backoffMs":500}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_tools_timeout_check CHECK (timeout_ms BETWEEN 1000 AND 300000),
  CONSTRAINT agent_tools_unique UNIQUE (agent_id, tool_name)
);

CREATE INDEX agent_tools_workspace_id_idx ON agent_tools (workspace_id);
CREATE INDEX agent_tools_agent_id_idx ON agent_tools (agent_id);

-- ---------------------------------------------------------------------------
-- conversations (Section 10)
-- ---------------------------------------------------------------------------
CREATE TABLE conversations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  agent_id     uuid        NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  title        text        NOT NULL DEFAULT 'New conversation',
  created_by   text        REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX conversations_workspace_id_idx ON conversations (workspace_id);
CREATE INDEX conversations_agent_id_idx ON conversations (agent_id);
CREATE INDEX conversations_updated_at_idx ON conversations (workspace_id, updated_at DESC);

-- ---------------------------------------------------------------------------
-- runs (Section 10) - one execution of the Section 5 loop
-- ---------------------------------------------------------------------------
CREATE TABLE runs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  agent_id           uuid        NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  conversation_id    uuid        REFERENCES conversations (id) ON DELETE SET NULL,
  status             text        NOT NULL DEFAULT 'queued',
  model              text        NOT NULL,
  input              text        NOT NULL DEFAULT '',
  output             text,
  error              text,
  -- Phase 1: token and estimated cost tracking.
  prompt_tokens      integer     NOT NULL DEFAULT 0,
  completion_tokens  integer     NOT NULL DEFAULT 0,
  total_tokens       integer     NOT NULL DEFAULT 0,
  estimated_cost_usd numeric(12, 6) NOT NULL DEFAULT 0,
  iterations         integer     NOT NULL DEFAULT 0,
  created_by         text        REFERENCES users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  started_at         timestamptz,
  finished_at        timestamptz,
  CONSTRAINT runs_status_check
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled'))
);

CREATE INDEX runs_workspace_id_idx ON runs (workspace_id);
CREATE INDEX runs_agent_id_idx ON runs (agent_id);
CREATE INDEX runs_conversation_id_idx ON runs (conversation_id);
CREATE INDEX runs_created_at_idx ON runs (workspace_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- messages (Section 10) - "Chat messages and tool messages"
-- ---------------------------------------------------------------------------
CREATE TABLE messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  conversation_id uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  run_id          uuid        REFERENCES runs (id) ON DELETE SET NULL,
  role            text        NOT NULL,
  content         text        NOT NULL DEFAULT '',
  -- Assistant turns that call tools; shape follows the provider's tool_calls.
  tool_calls      jsonb,
  -- Set on role='tool' rows, linking the result back to its call.
  tool_call_id    text,
  tool_name       text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_role_check CHECK (role IN ('system', 'user', 'assistant', 'tool'))
);

CREATE INDEX messages_workspace_id_idx ON messages (workspace_id);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at);
CREATE INDEX messages_run_id_idx ON messages (run_id);

-- ---------------------------------------------------------------------------
-- run_events (Section 10) - "Detailed execution timeline".
-- Section 12 requires planning, tool calls, results, approvals and completion;
-- the UI in Step 9 is built on top of exactly these rows.
-- ---------------------------------------------------------------------------
CREATE TABLE run_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  run_id       uuid        NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  -- Monotonic per run, so the timeline has a stable order.
  seq          integer     NOT NULL,
  type         text        NOT NULL,
  data         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT run_events_type_check CHECK (type IN (
    'run_started',
    'planning',
    'message_delta',
    'message_completed',
    'tool_call',
    'tool_result',
    'approval_requested',
    'approval_resolved',
    'usage',
    'run_completed',
    'run_failed',
    'run_cancelled'
  )),
  CONSTRAINT run_events_seq_unique UNIQUE (run_id, seq)
);

CREATE INDEX run_events_workspace_id_idx ON run_events (workspace_id);
CREATE INDEX run_events_run_seq_idx ON run_events (run_id, seq);

COMMIT;
