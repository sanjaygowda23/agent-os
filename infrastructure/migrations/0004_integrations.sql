-- agent-os :: 0004_integrations
--
-- Roadmap Section 10: `integrations` - "External integrations".
-- Section 3 Phase 3 requires configurable MCP servers, dynamic tool discovery
-- and MCP tool execution.
--
-- An integration is a *configured connection* to an external tool server. The
-- tools it offers are discovered at connect time, not stored here - that is
-- what "dynamic tool discovery" means, and a server may change its tool list
-- between connections.

BEGIN;

CREATE TABLE integrations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- Short, stable handle used to namespace this server's tools as
  -- mcp__<slug>__<tool>, so two servers offering "search" cannot collide.
  slug         text        NOT NULL,
  name         text        NOT NULL,
  -- Only MCP today. The column exists because Section 10 calls this table
  -- "External integrations" rather than "MCP servers".
  kind         text        NOT NULL DEFAULT 'mcp',
  transport    text        NOT NULL,
  -- stdio: {command, args[], env{}}   sse/http: {url, headers{}}
  -- May contain credentials - see docs/security.md.
  config       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  enabled      boolean     NOT NULL DEFAULT true,
  -- Result of the last connection attempt, so a broken server is visible in
  -- the UI rather than only failing at run time.
  status       text        NOT NULL DEFAULT 'unknown',
  last_error   text,
  last_connected_at timestamptz,
  tool_count   integer     NOT NULL DEFAULT 0,
  created_by   text        REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT integrations_kind_check CHECK (kind IN ('mcp')),
  CONSTRAINT integrations_transport_check CHECK (transport IN ('stdio', 'sse', 'http')),
  CONSTRAINT integrations_status_check
    CHECK (status IN ('unknown', 'connected', 'failed')),
  CONSTRAINT integrations_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{0,38}$'),
  CONSTRAINT integrations_slug_unique UNIQUE (workspace_id, slug)
);

CREATE INDEX integrations_workspace_id_idx ON integrations (workspace_id);
CREATE INDEX integrations_enabled_idx ON integrations (workspace_id, enabled);

COMMIT;
