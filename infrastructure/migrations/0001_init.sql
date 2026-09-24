-- agent-os :: 0001_init
--
-- Roadmap Section 10 (Core Database Model), Step 1 (Foundation) slice only:
--   users             - Users
--   workspaces        - Multi-tenant workspace boundary
--   workspace_members - Workspace membership and roles
--
-- The other twelve Section 10 tables are created by the step that first uses
-- them (agents/agent_tools in Step 2, conversations/messages/runs/run_events in
-- Step 2, memories/documents/chunks in Step 4, integrations in Step 5, tasks/
-- artifacts in Step 8).
--
-- sessions / accounts / verifications are Better Auth's required schema
-- (Section 8 fixes Better Auth as the auth layer). See
-- docs/decisions/0004-better-auth-schema-mapping.md.

BEGIN;

-- ---------------------------------------------------------------------------
-- users (Section 10)
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id             text PRIMARY KEY,
  email          text        NOT NULL UNIQUE,
  name           text        NOT NULL DEFAULT '',
  email_verified boolean     NOT NULL DEFAULT false,
  image          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Better Auth session/credential storage
-- ---------------------------------------------------------------------------
CREATE TABLE sessions (
  id         text PRIMARY KEY,
  user_id    text        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token      text        NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE accounts (
  id                       text PRIMARY KEY,
  user_id                  text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  account_id               text NOT NULL,
  provider_id              text NOT NULL,
  access_token             text,
  refresh_token            text,
  id_token                 text,
  access_token_expires_at  timestamptz,
  refresh_token_expires_at timestamptz,
  scope                    text,
  password                 text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, account_id)
);

CREATE INDEX accounts_user_id_idx ON accounts (user_id);

CREATE TABLE verifications (
  id         text PRIMARY KEY,
  identifier text        NOT NULL,
  value      text        NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX verifications_identifier_idx ON verifications (identifier);

-- ---------------------------------------------------------------------------
-- workspaces (Section 10: "Multi-tenant workspace boundary")
-- ---------------------------------------------------------------------------
CREATE TABLE workspaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text        NOT NULL,
  slug       text        NOT NULL UNIQUE,
  owner_id   text        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspaces_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$')
);

CREATE INDEX workspaces_owner_id_idx ON workspaces (owner_id);

-- ---------------------------------------------------------------------------
-- workspace_members (Section 10: "Workspace membership and roles")
-- ---------------------------------------------------------------------------
CREATE TABLE workspace_members (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id      text        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role         text        NOT NULL DEFAULT 'member',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_members_role_check
    CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  CONSTRAINT workspace_members_unique UNIQUE (workspace_id, user_id)
);

CREATE INDEX workspace_members_workspace_id_idx ON workspace_members (workspace_id);
CREATE INDEX workspace_members_user_id_idx ON workspace_members (user_id);

COMMIT;
