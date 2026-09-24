# 0010 — The runtime embeds locally and calls back for retrieval

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 4 (Memory/RAG)
- **Revisits:** [0005](./0005-runtime-persistence-boundary.md)

## Context

ADR 0005 made the agent runtime stateless: it holds no database connection, and `apps/api` is the only writer. It flagged that Step 4 would test that boundary, because RAG retrieval needs pgvector queries from the runtime — `knowledge_search` runs inside the Section 5 loop.

Three options:

1. Give the runtime a read-only database connection.
2. Have the runtime send the **query text** to the API, which embeds and searches.
3. Have the runtime **embed locally** and send the resulting vector to the API, which searches.

## Decision

Option 3. The runtime embeds the query with its own provider, then POSTs the vector to `/internal/search/chunks` or `/internal/search/memories`. The API runs the SQL and scopes it to the workspace.

Memory writes go the same way (`POST /internal/memories`), so ADR 0005 stands unweakened: the API is still the only writer, and still the only place the Section 10 tenant boundary is enforced.

These routes are **not** under `/api`, carry no user session, and are authorised by `INTERNAL_API_TOKEN` compared in constant time. An unset token makes them refuse everything rather than allow everything.

## Why not the alternatives

- **A read-only connection (1)** would put a second data-access layer, a second connection pool and a second copy of the tenant-scoping rule in Python. The scoping rule is the thing most worth having in exactly one place.
- **Sending the query text (2)** would need an embedding implementation on the Node side — or a runtime → API → runtime round trip to reuse the Python one. Sending the vector avoids both: one embedding implementation, one hop.

## Consequences

- A retrieval is a network hop, so `knowledge_search` costs an embed plus a round trip. Both are small next to the LLM call that follows.
- The embedding dimension is now a contract in three places — the runtime's `EMBEDDING_DIM`, `EMBEDDING_DIMENSION` in `packages/types`, and `vector(768)` in the migration. The runtime rejects a mismatched vector with a message naming the fix, and `internalSearchSchema` rejects a wrong-length array at the boundary.
- `INTERNAL_API_TOKEN` must be set in any deployment where the runtime and API are separately reachable, and the internal routes must not be exposed publicly. Recorded in `docs/security.md`.
