# 0005 — The agent runtime holds no database connection

- **Status:** Accepted
- **Date:** 2026-09-22
- **Step:** 2 (Agent runtime)

## Context

Section 9 puts `executor/` in the Python `services/agent-runtime`, so the Section 5 loop runs there. Section 10 requires `runs`, `messages` and `run_events` to be written as a run proceeds. The roadmap does not say which process writes them.

Both could: the runtime already has the events, and `apps/api` already has migrations, a schema and the tenant boundary.

## Decision

`apps/api` is the **only** writer. The runtime is stateless: it receives everything it needs in the `POST /runs` body and streams `StreamEvent` frames back over SSE. The API persists each frame as a `run_events` row and applies the implied `runs` / `messages` updates (`apps/api/src/services/run-recorder.ts`).

The runtime has no database driver in its dependencies. `workspace_id` is passed to it only so tools can be tenant-scoped.

## Why

- **One writer, one schema.** A second data-access layer in Python would mean maintaining the Section 10 model twice, in two languages, with no shared migration story.
- **The tenant boundary stays in one place.** Section 10 makes workspaces the boundary and `apps/api/src/plugins/workspace-scope.ts` enforces it. A Python process writing rows directly would be a second path that has to re-implement the same check.
- **The runtime stays testable without infrastructure.** `services/agent-runtime/tests/test_loop.py` exercises the whole loop — streaming, tools, retries, cancellation, cost — with no database and no network.
- It matches Section 2, which draws the control plane as the thing that owns application data.

## Consequences

- Conversation history is sent to the runtime on every run rather than queried there. At 200 messages this is fine; if it stops being fine, the fix is context compaction in `context/builder.py`, which is where Step 4 works anyway.
- If the API dies mid-run, the run is left at `running`. `RunRecorder.failUnfinished` closes that off for a broken stream, but a hard API crash needs a sweeper — a natural fit for the Step 8 worker.
- **Step 4 will revisit this.** RAG retrieval needs pgvector queries from Python. The likely resolution is a read-only connection for retrieval while writes stay with the API; that is a decision for Step 4, with its own ADR.
