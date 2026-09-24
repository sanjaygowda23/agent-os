-- agent-os :: 0005_multi_agent
--
-- Roadmap Section 6 and Section 3 Phase 6:
--   agent registry, supervisor agent, sub-agent spawning,
--   researcher/coder/analyst/reviewer roles, parallel agent execution,
--   agent-to-agent result passing.
--
-- No new Section 10 table: multi-agent is a property of `agents` and `runs`,
-- not a new entity. Section 6's diagram is a supervisor delegating to agents
-- that already exist in the workspace.

BEGIN;

-- ---------------------------------------------------------------------------
-- agents: roles (Section 3 Phase 6) and the right to delegate (Section 6)
-- ---------------------------------------------------------------------------

-- Section 3 Phase 6 names researcher, coder, analyst and reviewer. `custom`
-- is the default so existing agents keep working; `supervisor` is the one
-- that delegates.
ALTER TABLE agents
  ADD COLUMN role text NOT NULL DEFAULT 'custom';

ALTER TABLE agents
  ADD CONSTRAINT agents_role_check
  CHECK (role IN ('supervisor', 'researcher', 'coder', 'analyst', 'reviewer', 'custom'));

-- Delegation is an explicit capability rather than an implication of the
-- role, so an operator can see and revoke it. Section 6: "the supervisor
-- decides when to delegate and combines results."
ALTER TABLE agents
  ADD COLUMN can_delegate boolean NOT NULL DEFAULT false;

-- How deep this agent's delegations may nest. A supervisor delegating to a
-- supervisor is legitimate; unbounded recursion is not.
ALTER TABLE agents
  ADD COLUMN max_delegation_depth integer NOT NULL DEFAULT 2;

ALTER TABLE agents
  ADD CONSTRAINT agents_max_delegation_depth_check
  CHECK (max_delegation_depth BETWEEN 1 AND 5);

CREATE INDEX agents_role_idx ON agents (workspace_id, role);

-- ---------------------------------------------------------------------------
-- runs: which run spawned this one (Section 3 Phase 6: sub-agent spawning)
-- ---------------------------------------------------------------------------

ALTER TABLE runs
  ADD COLUMN parent_run_id uuid REFERENCES runs (id) ON DELETE CASCADE;

-- 0 is a top-level run. Stored rather than derived so the depth limit can be
-- checked without walking the parent chain.
ALTER TABLE runs
  ADD COLUMN depth integer NOT NULL DEFAULT 0;

ALTER TABLE runs
  ADD CONSTRAINT runs_depth_check CHECK (depth BETWEEN 0 AND 5);

CREATE INDEX runs_parent_run_id_idx ON runs (parent_run_id);

-- ---------------------------------------------------------------------------
-- run_events: delegation on the timeline (Section 12)
-- ---------------------------------------------------------------------------
--
-- Section 12 requires the live timeline to show what the agent is doing.
-- Delegation is the most significant thing a supervisor does, so it gets its
-- own events rather than being buried inside a `delegate` tool result.

ALTER TABLE run_events DROP CONSTRAINT run_events_type_check;

ALTER TABLE run_events
  ADD CONSTRAINT run_events_type_check CHECK (type IN (
    'run_started',
    'planning',
    'message_delta',
    'message_completed',
    'tool_call',
    'tool_result',
    'approval_requested',
    'approval_resolved',
    'usage',
    'delegation_started',
    'delegation_completed',
    'run_completed',
    'run_failed',
    'run_cancelled'
  ));

COMMIT;
