-- agent-os :: 0007_workflows
--
-- Roadmap Section 3 Phase 8 (Visual Workflow Builder):
--   React Flow-based workflow editor
--   Agent, tool, condition, parallel, approval and end nodes
--   Save and execute workflows
--
-- Section 10 does not name a workflows table - it lists the core data model,
-- and a saved workflow is Phase 8 feature state. Same reasoning as
-- `approvals` in 0006 and Better Auth's tables in 0001: all fifteen Section 10
-- tables exist, and this is in addition to them.

BEGIN;

CREATE TABLE workflows (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name         text        NOT NULL,
  description  text        NOT NULL DEFAULT '',
  -- The React Flow graph: {nodes: [...], edges: [...]}. Stored whole rather
  -- than normalised into node/edge tables - it is edited and executed as one
  -- document, and never queried by node.
  graph        jsonb       NOT NULL DEFAULT '{"nodes":[],"edges":[]}'::jsonb,
  enabled      boolean     NOT NULL DEFAULT true,
  last_run_id  uuid        REFERENCES runs (id) ON DELETE SET NULL,
  last_run_at  timestamptz,
  run_count    integer     NOT NULL DEFAULT 0,
  created_by   text        REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workflows_name_unique UNIQUE (workspace_id, name)
);

CREATE INDEX workflows_workspace_id_idx ON workflows (workspace_id);

-- ---------------------------------------------------------------------------
-- runs: a run may be a workflow execution
-- ---------------------------------------------------------------------------
--
-- Workflow execution emits the same `run_events` as an agent run, so the
-- Section 12 timeline renders both without knowing the difference. This
-- column is what tells them apart after the fact.
ALTER TABLE runs
  ADD COLUMN workflow_id uuid REFERENCES workflows (id) ON DELETE SET NULL;

CREATE INDEX runs_workflow_id_idx ON runs (workflow_id);

COMMIT;
