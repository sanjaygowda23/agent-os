-- agent-os :: 0006_tasks_artifacts
--
-- Roadmap Section 10, the last two tables:
--   tasks     - Scheduled/background tasks
--   artifacts - Generated files and outputs
--
-- Plus `approvals`, which Section 3 Phase 7 and Section 7 require
-- ("Require approval for sensitive actions") but Section 10 does not name -
-- the same situation as Better Auth's session tables in 0001. A pending
-- approval is queryable state with a lifecycle, not an event, so it gets a
-- table rather than being derived from `run_events`.

BEGIN;

-- ---------------------------------------------------------------------------
-- runs: a run can now pause for a human
-- ---------------------------------------------------------------------------

ALTER TABLE runs DROP CONSTRAINT runs_status_check;

ALTER TABLE runs
  ADD CONSTRAINT runs_status_check CHECK (status IN (
    'queued',
    'running',
    -- Waiting on a human decision (Section 7). Distinct from 'running' so a
    -- paused run is visible rather than looking stuck.
    'awaiting_approval',
    'completed',
    'failed',
    'cancelled'
  ));

-- ---------------------------------------------------------------------------
-- approvals (Section 7, Section 3 Phase 7: human-in-the-loop)
-- ---------------------------------------------------------------------------
CREATE TABLE approvals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  run_id       uuid        NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  -- The model's own id for the call, so the decision is bound to exactly the
  -- invocation that asked for it and cannot be replayed against another.
  tool_call_id text        NOT NULL,
  tool_name    text        NOT NULL,
  arguments    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status       text        NOT NULL DEFAULT 'pending',
  reason       text,
  decided_by   text        REFERENCES users (id) ON DELETE SET NULL,
  decided_at   timestamptz,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approvals_status_check
    CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  CONSTRAINT approvals_call_unique UNIQUE (run_id, tool_call_id)
);

CREATE INDEX approvals_workspace_id_idx ON approvals (workspace_id);
CREATE INDEX approvals_run_id_idx ON approvals (run_id);
-- Backs "what is waiting for me?" without scanning decided rows.
CREATE INDEX approvals_pending_idx ON approvals (workspace_id, status)
  WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- tasks (Section 10) - "Scheduled/background tasks"
-- ---------------------------------------------------------------------------
CREATE TABLE tasks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  agent_id      uuid        NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  name          text        NOT NULL,
  -- 'once' runs in the background now; 'scheduled' repeats on a cron.
  kind          text        NOT NULL DEFAULT 'once',
  cron_expression text,
  -- The message the agent is given each time the task fires.
  input         text        NOT NULL,
  enabled       boolean     NOT NULL DEFAULT true,
  last_run_id   uuid        REFERENCES runs (id) ON DELETE SET NULL,
  last_run_at   timestamptz,
  last_status   text,
  run_count     integer     NOT NULL DEFAULT 0,
  created_by    text        REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tasks_kind_check CHECK (kind IN ('once', 'scheduled')),
  -- A scheduled task without a cron expression would never fire, and a
  -- one-off with one would be misleading.
  CONSTRAINT tasks_cron_required CHECK (
    (kind = 'scheduled' AND cron_expression IS NOT NULL)
    OR (kind = 'once' AND cron_expression IS NULL)
  )
);

CREATE INDEX tasks_workspace_id_idx ON tasks (workspace_id);
CREATE INDEX tasks_agent_id_idx ON tasks (agent_id);
CREATE INDEX tasks_scheduled_idx ON tasks (workspace_id, kind, enabled);

-- ---------------------------------------------------------------------------
-- artifacts (Section 10) - "Generated files and outputs"
-- ---------------------------------------------------------------------------
CREATE TABLE artifacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- Which run produced it. Nullable so an artifact outlives its run's
  -- deletion rather than vanishing with it.
  run_id       uuid        REFERENCES runs (id) ON DELETE SET NULL,
  name         text        NOT NULL,
  kind         text        NOT NULL,
  mime_type    text        NOT NULL DEFAULT 'application/octet-stream',
  -- Path inside the per-workspace file sandbox (decisions/0007). Section 8
  -- names Cloudflare R2; this stays local until object storage is wired.
  storage_path text        NOT NULL,
  byte_size    integer     NOT NULL DEFAULT 0,
  metadata     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_by   text        REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT artifacts_kind_check
    CHECK (kind IN ('report', 'csv', 'pdf', 'json', 'text', 'markdown', 'screenshot'))
);

CREATE INDEX artifacts_workspace_id_idx ON artifacts (workspace_id);
CREATE INDEX artifacts_run_id_idx ON artifacts (run_id);
CREATE INDEX artifacts_created_at_idx ON artifacts (workspace_id, created_at DESC);

COMMIT;
