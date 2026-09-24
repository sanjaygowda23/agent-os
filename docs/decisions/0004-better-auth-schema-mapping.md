# 0004 — Better Auth tables mapped onto the Section 10 names

- **Status:** Accepted
- **Date:** 2026-09-22
- **Step:** 1 (Foundation)

## Context

Section 8 fixes Better Auth as the auth layer. Section 10 lists `users` as a table, but says nothing about session storage. Better Auth requires four tables and defaults to singular names: `user`, `session`, `account`, `verification`.

Two things need reconciling: the roadmap's `users` versus Better Auth's `user`, and the three tables the roadmap does not mention.

## Decision

Configure the Drizzle adapter with `usePlural: true` so Better Auth writes to **`users`**, matching Section 10 literally.

Create `sessions`, `accounts` and `verifications` alongside it. These are auth infrastructure, not domain tables — Section 10 lists the application's data model, and every table it does list is still present.

`users.id` is `text` (Better Auth generates its own ids). Workspace-owned tables use `uuid` primary keys. Foreign keys to users are therefore `text`.

## Why

- Section 10 is a checklist; `users` should be spelled `users`.
- Fighting Better Auth's required schema would mean a custom adapter for no benefit.
- Leaving `users.id` as Better Auth's own id avoids a translation layer on every session lookup.

## Consequences

The database has four tables Section 10 does not list. Any later table referencing a user uses `text`, not `uuid` — worth noting when Step 2 adds `agents.created_by` and similar columns.
