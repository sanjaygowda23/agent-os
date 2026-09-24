# 0013 — Delegation is a tool, and sub-agents run their own loop

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 6 (Multi-agent)

## Context

Section 6 specifies the shape:

> Each agent can have its own system prompt, tools, context and execution. The supervisor decides when to delegate and combines results.

Section 3 Phase 6 adds an agent registry, sub-agent spawning, researcher/coder/analyst/reviewer roles, parallel agent execution and agent-to-agent result passing.

The roadmap does not say *how* a supervisor delegates. The obvious alternative is a separate orchestration mode — a supervisor loop distinct from the Section 5 loop, with its own planning and dispatch.

## Decision

**Delegation is a tool.** A `delegate` tool is added to the registry for any agent with `can_delegate`, over the other agents in its workspace. The supervisor runs the ordinary Section 5 loop and decides to delegate exactly as it decides to use any other tool.

**A sub-agent runs its own `execute_run`.** Same loop, its own `AgentConfig`, its own system prompt, its own tool policy, and a fresh context containing the delegated task — not the supervisor's conversation. That is what makes it a separate execution rather than a continuation.

**Combining stays with the supervisor.** The tool returns each sub-agent's output as a tool result; the supervisor writes the final answer in its next turn. The tool does not summarise or merge, because Section 6 assigns that to the supervisor.

**Several tasks in one call run concurrently** via `asyncio.gather` — Phase 6's "parallel agent execution". This is why delegation is one tool taking a list rather than one tool per sub-agent: a list is what makes parallelism expressible in a single model turn.

## Why not a separate orchestration mode

- Section 5 says the loop should be implemented directly and be explainable. A second execution path would mean two loops to reason about, and the supervisor's behaviour would stop being visible as tool calls on the timeline.
- Every Section 7 control already applies to tools. As a tool, delegation inherits the allow/deny list, the read/write split, approval gating, the timeout and the retry policy for free. A separate mode would need all of it re-implemented.
- The model already knows how to choose tools. Delegation becomes a capability it weighs against its other options rather than a mode something else puts it in.

## Guards

Four things would otherwise go wrong, so each is explicit:

| Risk | Guard |
|---|---|
| Unbounded recursion | `max_delegation_depth` (1–5, default 2), checked before any sub-agent starts; `runs.depth` is stored, not derived |
| An agent delegating to itself | Refused by name |
| Sub-agent tokens escaping cost tracking | `ToolContext.report_usage` folds them into the parent run's total |
| Sub-agent work being invisible | `delegation_started` / `delegation_completed` events on the parent timeline |

The last two needed new plumbing: `ToolContext` gained optional `emit` and `add_usage` sinks. No other tool uses them, and both are optional, so a tool that merely computes something is unaffected.

One sub-agent failing does not lose the others' work — `gather(return_exceptions=True)`, and the supervisor is told which succeeded.

Cancelling the parent cancels its children: sub-agents share the parent's `RunHandle` rather than getting their own, so a cancel propagates instead of orphaning in-flight work.

## Consequences

- **Sub-runs are not rows in `runs`.** Their events land on the parent's timeline with a depth marker. Giving each a row would need the stateless runtime to call back to the API mid-run for every spawn (ADR 0005). `runs.parent_run_id` and `runs.depth` exist for when Step 8 moves execution onto the worker and that becomes cheap.
- Delegation is classified `write`, because a sub-agent may use write tools. An operator assigning `delegate` is accepting that.
- `delegate` is not retried. Retrying a whole sub-agent run doubles the cost of a failure.
- A delegated task is written by the supervisor to stand alone. If it writes a poor task, the sub-agent has no conversation to fall back on — the cost of separate contexts, and the reason the supervisor's prompt says so explicitly.
