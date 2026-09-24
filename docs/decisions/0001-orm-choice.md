# 0001 — Drizzle as the ORM, raw SQL as the migration format

- **Status:** Accepted
- **Date:** 2026-09-22
- **Step:** 1 (Foundation)

## Context

The roadmap fixes PostgreSQL and pgvector (Section 8) and puts migrations at `infrastructure/migrations` (Section 9), but names no ORM. Something has to give `apps/api` typed access to the Section 10 tables.

## Decision

Use **Drizzle ORM** with `postgres.js` for queries, and keep **plain `.sql` files** in `infrastructure/migrations/` as the migration format, applied by a small runner (`packages/database/src/migrate.ts`) that tracks applied files in a `_migrations` table by checksum.

The Drizzle schema in `packages/database/src/schema.ts` mirrors the SQL; the SQL is what runs.

## Why

- Drizzle's schema is plain TypeScript, so the Section 10 model is readable as code rather than a generated artifact — it stays explainable, which is the roadmap's stated goal (Section 5).
- Raw SQL migrations keep `infrastructure/migrations/` meaningful as Section 9 intends, and pgvector's `CREATE EXTENSION` / `vector` columns / ivfflat indexes (Step 4) are expressible without waiting on ORM support.
- No separate query engine or generate step, which matters for the free-tier hosts in Section 13.

## Alternatives

- **Prisma** — heavier, needs a generate step, and pgvector support requires escape hatches.
- **Raw `pg` only** — no type safety across the many tables Section 10 requires.

## Consequences

The schema is written twice (SQL + Drizzle). Every schema change must land in both; a mismatch shows up as a type error or a failing integration test. Applied migrations are immutable — the runner refuses a file whose checksum changed.
