# 0003 — apps/worker talks to services/agent-runtime over HTTP

- **Status:** Accepted (provisional — revisit at Step 2)
- **Date:** 2026-09-22
- **Step:** 1 (Foundation)

## Context

Section 2 puts the Task/Job Queue and Agent Worker beside the Agent Runtime, and Section 8 makes the runtime Python + FastAPI while the worker is Node. The roadmap does not say how they communicate.

Nothing is built yet, but the choice shapes Steps 2 and 8, so it is recorded now.

## Decision

`apps/worker` calls `services/agent-runtime` over **HTTP**, with **SSE** for streaming run events back. BullMQ (Section 8) remains the queue between the API and the worker; it is not used as an RPC channel to Python.

Boundaries:

```
apps/api ──BullMQ(Redis)──> apps/worker ──HTTP/SSE──> services/agent-runtime (FastAPI)
                                    │
                                    └── writes run_events to Postgres
```

## Why

- FastAPI is already an HTTP server (Section 8); it needs no extra transport.
- SSE matches the streaming the roadmap requires in Phase 1 and the live run timeline in Phase 7, and Section 15 lists SSE as a talking point.
- Keeping BullMQ between API and worker preserves the Section 2 split: the queue schedules work, the runtime executes it.
- One less moving piece than a second broker, which Section 14 argues for.

## Alternatives

- **gRPC** — better typing, but adds codegen to both toolchains for one internal hop.
- **Redis pub/sub as RPC** — reuses Redis, but conflates queueing with request/response and complicates backpressure and cancellation.
- **Python worker, no Node worker** — contradicts Section 9, which lists `apps/worker`.

## Consequences

Run cancellation (Phase 1) needs an explicit cancel endpoint on the runtime; an abandoned HTTP connection is not enough. Revisit once the Step 2 event shape is real.
