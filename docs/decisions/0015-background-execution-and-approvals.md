# 0015 — Runs execute in the worker, and approvals pause them at the tool boundary

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 8 (Production-like features)
- **Completes:** [0003](./0003-worker-to-agent-runtime-transport.md)

## Context

Section 3 Phase 7 asks for Redis + BullMQ background jobs, scheduled tasks and human-in-the-loop approvals. Section 7 requires approval for sensitive actions, which Steps 3–7 could only honour by **refusing** the call — there was nowhere to ask.

These are the same problem. A run that pauses for a human cannot hold an HTTP request open: the person may take minutes, the tab may close, and the run must survive both.

## Decision

**Runs execute in `apps/worker`.** `POST /api/runs` creates the records, enqueues a BullMQ job and returns `202` with a run id. The worker picks it up and drives it against the runtime over HTTP/SSE — the transport ADR 0003 planned for exactly this step.

**Clients watch with `GET /api/runs/:id/stream`,** which tails `run_events` from Postgres rather than proxying the runtime. Consequences worth having: a client can join late, reconnect with `Last-Event-ID`, or watch a run someone else started, because the events are already durable. A single stream is capped and the client reconnects, so an abandoned tab cannot hold a connection forever.

**Approvals gate inside `ToolRegistry.execute`, before the tool runs.** A gated call creates an `approvals` row, marks the run `awaiting_approval`, and polls the control plane until someone decides. Approved, it proceeds; denied, it comes back as a *failed tool result* so the model can choose something else rather than the run dying.

The gate lives in the policy layer where every other Section 7 check already is, so it applies identically to native tools, MCP tools and delegation — nothing about a tool changes to support it.

## Why the gate is not in the tool

A tool that asked for its own approval could act first and ask after, and every new tool would have to remember to. Putting it in the registry means the guarantee is structural: **there is no path from a gated definition to `tool.execute` that skips it.**

## Details that matter

- **Decisions bind to `tool_call_id`.** Approving one call cannot authorise a different one, and a unique constraint on `(run_id, tool_call_id)` means a retried call reuses its request rather than opening a second.
- **Deciding is conditional on `status = 'pending'`.** Two reviewers racing cannot both decide; the second gets a 409 instead of silently overwriting.
- **Approvals expire.** A run holding a worker slot because nobody looked is worse than one that fails and can be retried. The deadline is enforced by the runtime *and* on read, so a stale request cannot sit pending because no sweeper ran.
- **No approver means no.** If the gate is unavailable, the call is refused. Section 7 says these actions need approval; "nobody could be asked" is not approval.
- **`approvals` is not a Section 10 table.** Section 10 lists the application's data model and does not name approvals, but a pending approval is queryable state with a lifecycle, not an event — the same reasoning as Better Auth's session tables in ADR 0004. All fifteen Section 10 tables exist.

## Dependency direction

The worker needs the run-building and execution logic; the API needs the queue definitions. Rather than duplicate either — or add a package, which Section 9's fixed list does not allow — both live in `apps/api/src/services` and the worker depends on `@agent-os/api`. One direction, worker → api, no cycle.

## Consequences

- **Redis is now required to start a run.** If the queue is unreachable the run is marked failed with that reason, rather than sitting at `queued` forever looking stuck.
- Interactive chat gained a little latency: events arrive via a ~400ms poll rather than a direct proxy. Redis pub/sub would remove it, and is the obvious upgrade if it ever matters.
- A run waiting for approval holds a worker slot for up to `APPROVAL_TIMEOUT_S`. With the default concurrency of 4, several paused runs can starve the queue — worth raising concurrency on a deployment that leans on approvals.
- Artifacts are stored in the workspace sandbox, not Cloudflare R2. Section 8 names R2 and the `artifacts` row already carries a `storage_path`, so moving them is a storage-adapter change rather than a schema one.
