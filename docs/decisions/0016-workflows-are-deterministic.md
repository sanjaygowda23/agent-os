# 0016 — Workflows are a separate, deterministic executor that emits the same events

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 9 (UI polish)

## Context

Section 3 Phase 8 asks for a React Flow editor with agent, tool, condition, parallel, approval and end nodes, and for workflows to be saved and executed.

Section 5 already has an execution model — the agent loop — and the obvious temptation is to make workflows a mode of it, or to turn a graph into a prompt and let a supervisor follow it.

## Decision

**A workflow is deterministic orchestration, so it gets its own executor.** In the Section 5 loop the *model* decides what happens next; in a workflow the *graph* does. Those are different things, and collapsing them would make both harder to explain — which Section 5 explicitly cares about.

**But it emits the same `run_events`.** A workflow execution is an ordinary `runs` row with a `workflow_id`, writing the same event vocabulary. Three things follow for free: it appears in the Runs list, the Section 12 timeline renders it without knowing what it is, and approvals reuse the Step 8 table and UI.

**Each node is a thin wrapper over something that already exists.** An `agent` node runs that agent's own Section 5 loop as a child run; a `tool` node goes through the Section 4 registry; an `approval` node creates a Step 8 approval. The builder adds a way to *arrange* capabilities, not a second set of them.

## Why not turn the graph into a prompt

It would be less code, and it would not do what the roadmap asks. "Execute workflows" means the graph determines the order — a condition node takes the branch its test says, not the branch a model prefers. A prompt-based version would be a suggestion, and a parallel node would not actually be parallel.

## Conditions are not an expression language

`contains:`, `not-contains:`, `equals:`, `matches:`, `empty`, `not-empty`, tested against the incoming output.

Anything richer means evaluating user-supplied expressions, which is the hole `tools/calculator.py` exists to avoid, and Section 14 warns against building a language nobody asked for. An unrecognised expression evaluates to **false**, not true: a workflow should never take a branch because its test was malformed.

## Guards

- `MAX_STEPS` bounds execution, so a cyclic graph terminates rather than running forever.
- `validateWorkflow` runs in the editor *and* in the API, and execution is refused if it reports anything. A workflow that fails halfway has often already applied a side effect; refusing to start is the better failure.
- Saving an invalid graph **is** allowed — a half-built workflow is the normal state of one being edited. Only execution is gated.
- Approval-gated tools are not offered on a `tool` node. A workflow that needs a human decision should use an `approval` node, where the pause is visible in the graph rather than hidden inside a node.

## The sidebar

Section 12 fixes the sidebar at ten entries and Workflows is not one of them, so the builder is reached from **Automations** rather than becoming an eleventh. The roadmap's UI structure is a specification, not a starting point.

## Consequences

- `workflows` is not a Section 10 table. Section 10 lists the core data model; a saved graph is Phase 8 feature state — the same reasoning as `approvals` in ADR 0015 and Better Auth's tables in ADR 0004. All fifteen Section 10 tables exist.
- The graph is stored whole as JSONB rather than normalised into node and edge tables. It is edited and executed as one document and never queried by node, so normalising it would buy nothing.
- A workflow run reports zero tokens and zero cost at the top level; the agent nodes' own child runs carry theirs. Rolling them up would be a genuine improvement and is not done.
- Deleting a workflow keeps its past runs, with `workflow_id` set to null. The history of what ran is worth more than the link back to a definition that no longer exists.
