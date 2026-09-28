# Architecture

Source of truth: *Agentic Application – Interview Project Roadmap* (`agentic_application_interview_roadmap-1.pdf`). Section numbers below refer to it.

## Core principle (Section 1)

> The model decides, the runtime executes, tools interact with the outside world, memory provides context, policies control what is allowed, and workers handle long-running execution.

## High-level architecture (Section 2)

```
User
 |
 v
Web Application
 |
 v
API Gateway / Control Plane
 |-----------------------------|
 v                             v
Agent Runtime              Task / Job Queue
 |                             |
 |-- Planner / LLM             v
 |-- Tool Registry        Agent Worker
 |-- Memory / RAG
 |-- Policy Engine
 |-- Sub-agents
 |
 |------ Tools / MCP / Browser / Files / APIs
```

## How that maps onto the repository (Section 9)

| Roadmap box | Code |
|---|---|
| Web Application | `apps/web` (Next.js) |
| API Gateway / Control Plane | `apps/api` (Fastify) |
| Agent Runtime | `services/agent-runtime` (Python + FastAPI) |
| Agent Worker | `apps/worker` |
| Tool Registry | `packages/tool-sdk` + `services/agent-runtime/tools` |
| Memory / RAG | `services/agent-runtime/memory`, `chunks` table with pgvector |
| Policy Engine | `agent_tools` permissions + approvals |

## Build status

| Step (Section 16) | Status |
|---|---|
| 1. Foundation — Next.js, Fastify, PostgreSQL, auth, workspace | **Done** |
| 2. Agent runtime — LLM abstraction, the loop, streaming, tool calls, runs, cancellation, cost | **Done** |
| 3. Tools — standard interface, search, fetch, files, calculator, data, code execution, policies | **Done** |
| 4. Memory / RAG — uploads, extraction, chunking, embeddings, pgvector, memory | **Done** |
| 5. MCP — client, dynamic discovery, execution, configurable servers | **Done** |
| 6. Multi-agent — registry, supervisor, sub-agents, parallel execution | **Done** |
| 7. Browser agent — Playwright, open/click/type/extract/screenshot | **Done** |
| 8. Production-like features — queue, scheduler, approvals, artifacts, observability | **Done** |
| 9. UI polish — timeline, tool inspector, memory explorer, workflow builder | **Done** |

## Step 1 — Foundation

### Request path

```
browser ──cookie──> apps/api
                      │
                      ├── /api/auth/*        Better Auth (sign-up, sign-in, session)
                      │
                      ├── onRequest hook     resolve session → request.user
                      ├── preHandler hook    x-workspace-id → verify membership → request.workspace
                      │
                      └── route handlers     every query filtered by request.workspace.id
```

### The workspace boundary

Section 10 calls `workspaces` the "multi-tenant workspace boundary" and Section 15 lists multi-tenancy as a system-design talking point. It is enforced in one place — `apps/api/src/plugins/workspace-scope.ts`:

1. The active workspace arrives in the `x-workspace-id` header.
2. The plugin joins `workspace_members` against the signed-in user. No membership row, no scope.
3. A non-member receives **404, not 403** — whether a workspace exists is itself tenant information.
4. Handlers read `request.workspace.id` and never trust a workspace id from the request body.

Role checks (`viewer < member < admin < owner`) sit on top via `requireRole()`.

The frontend keeps only the *selected* workspace id in Zustand (`stores/workspace-store.ts`). It is a UI preference; the API re-verifies membership on every request, so a tampered value grants nothing.

### Tables so far (Section 10)

`users`, `workspaces`, `workspace_members` — plus Better Auth's `sessions`, `accounts`, `verifications` (see ADR 0004).

## Step 2 — Agent runtime

### Control plane vs. execution plane (Section 2)

```
browser ──SSE──> apps/api ──HTTP/SSE──> services/agent-runtime (Python)
                     │                          │
                     │                          └── the Section 5 loop
                     └── persists runs, messages, run_events
```

The runtime holds **no database connection**. It streams `StreamEvent` frames; the API is the only writer (ADR 0005). One event vocabulary runs end to end — the Python `RunEventType`, the `run_events.type` CHECK constraint, and the TypeScript `RunEventType` union are the same twelve names.

### The loop (Section 5)

`services/agent-runtime/executor/loop.py`, written out directly as Section 5 requires — no agent framework underneath it:

```
build context -> call LLM -> if tool call: execute tool -> append result -> call LLM again
```

Bounded by `agents.max_iterations`. Cancellation is cooperative: `POST /runs/{id}/cancel` sets an event the loop checks between steps, so a cancelled run still emits `run_cancelled` and records how far it got.

### Where the LLM abstraction lives

`packages/llm/models.json` is the catalog — which models exist, their context windows, tool support and prices — read by **both** the TypeScript package and `services/agent-runtime/catalog.py`. Provider calls live in `llm_provider.py` behind an `LLMProvider` ABC (ADR 0006).

Cost is kept at full precision through a run and rounded once, on the way into `runs.estimated_cost_usd numeric(12,6)`.

### Tables added (Section 10)

`agents`, `agent_tools`, `conversations`, `messages`, `runs`, `run_events` — nine of the fifteen Section 10 tables now exist. The remaining six are created by the step that first uses them (`memories`/`documents`/`chunks` in Step 4, `integrations` in Step 5, `tasks`/`artifacts` in Step 8).

## Step 3 — Tools

### One abstraction (Section 4)

`AgentTool` in `services/agent-runtime/tools/base.py`: name, description, JSON Schema, `execute`, permissions, timeout, retry. Native tools register through it now; MCP tools (Step 5) use the same interface rather than a second one.

`packages/tool-sdk` is the TypeScript half — the descriptor the API serves to the UI, and the policy check mirrored so the UI refuses a bad policy before saving it.

### Where the pieces live

| Concern | Location |
|---|---|
| Tool interface | `tools/base.py` |
| Timeout, retry, allow/deny, approval gating | `tools/registry.py` |
| Key validation, and where files actually live | `tools/storage.py` |
| Path containment, local backend | `tools/sandbox.py` |
| The nine tools | `tools/{web_search,url_fetch,files,calculator,data,code_exec}.py` |
| Catalogue → UI | runtime `GET /tools` → API `GET /api/tools` |

### Which tools an agent may use

`agent_tools` is an allowlist, not a description of what exists. The catalogue comes from the runtime (tools are a property of the build); the database stores only the operator's per-agent policy. At run time the two are joined — a tool with no descriptor is dropped rather than sent to the model without a schema.

### Section 7

This is the step where most of Section 7 becomes real: the read/write split, tool-level allow/deny, approval-by-refusal, the per-workspace file sandbox, SSRF checks on `url_fetch`, and Docker-isolated code execution with no fallback. `docs/security.md` records what is enforced and the one known weakness (the Docker socket mount).

## Step 4 — Memory / RAG

### The ingestion pipeline (Section 3, Phase 4)

```
upload -> extract & clean -> chunk -> embed -> pgvector
 (api)      (runtime)       (runtime) (runtime)  (api writes)
```

Extraction (PDF, DOCX, TXT, Markdown, CSV) and embedding happen in the Python runtime, which has the libraries. The API orchestrates and does every write, so ADR 0005 still holds: one writer, one place the tenant boundary is enforced.

A `documents` row is created as `processing` before the work starts, so a failure is visible with its reason instead of vanishing. Chunks and the `ready` flip land in one transaction — a document marked ready with half its chunks would return incomplete results forever. Only `ready` documents are searched.

### Retrieval without a database connection in the runtime

ADR 0005 said the runtime holds no database connection, and Step 4 did not weaken it. The runtime **embeds the query locally and sends the vector** to `/internal/search/*`; the API runs the pgvector SQL and scopes it to the workspace.

That ordering is the point: sending the query text instead would need a second embedding implementation on the Node side, or a runtime → API → runtime round trip. See ADR 0010.

Those internal routes sit outside `/api`, carry no user session, and are authorised by `INTERNAL_API_TOKEN` compared in constant time. Unset means refuse everything, not allow everything.

### Two kinds of memory

| Kind | Written by | Read |
|---|---|---|
| `semantic` | the `memory_save` tool, or by hand | injected into context, by similarity |
| `episodic` | automatically, when a run completes | same |

Episodic memories record "asked X, answered Y" so a later run sees what was actually done. They are written at importance 0.3, below the 0.5 default, so a fact the user deliberately asked to remember outranks an automatic transcript.

Memory retrieval **never fails a run**: if the embedding backend or the control plane is down, the run proceeds with no memories and logs it.

Uploaded documents are *not* injected into context. They are reached through `knowledge_search`, so the model decides when a lookup is worth doing and the retrieval appears on the run timeline as a tool call rather than silently inflating every prompt.

### Tables added (Section 10)

`documents`, `chunks`, `memories` — twelve of the fifteen Section 10 tables now exist. `integrations` arrives in Step 5, `tasks` and `artifacts` in Step 8.

## Step 5 — MCP

### One abstraction, as Section 4 requires

`McpTool` **is** an `AgentTool`. A tool discovered on an MCP server goes through the same registry, the same Section 7 allow/deny and approval checks, the same timeout and the same retry policy as `calculator`. The loop cannot tell the difference, and neither can the policy layer.

### Discovery is live

`integrations` stores the *connection*; the tool list is read at connect time and never stored. A server that gains, loses or renames a tool is reflected on the next run — that is what Phase 3's "dynamic tool discovery" means. Results are cached for 60s so a chatty workspace does not reconnect on every run.

### Registries compose per run

MCP servers are per workspace; the native registry is process-global. `ToolRegistry.with_tools()` returns a **new** registry for each run, so one workspace's MCP tools can never leak into another's. A discovered name that collides with a native tool is dropped rather than shadowing it.

```
POST /api/runs
  -> API reads enabled `integrations` for the workspace
  -> sends them with the run
  -> runtime discovers their tools, composes: native + MCP
  -> the Section 5 loop runs against that combined registry
```

### Read vs. write for a remote tool

MCP's `ToolAnnotations` (`readOnlyHint`, `destructiveHint`) answer Section 7's question directly and win when present. Otherwise a name/description heuristic decides, biased toward `write` — misclassifying a write tool as read-only is the dangerous direction. Either way it is only a default; the operator's `agent_tools` policy is what the registry enforces.

### The `mcp/` name collision

Section 9's `mcp/` directory is the same name as the SDK's own top-level package. The directory stays where Section 9 wants it, has no `__init__.py`, and its modules are named `mcp_client` / `mcp_tool` / `mcp_manager`. See ADR 0012.

### Tables added (Section 10)

`integrations` — **thirteen of the fifteen** Section 10 tables now exist. Only `tasks` and `artifacts` remain, both in Step 8.

## Step 6 — Multi-agent

### Section 6's shape

```
        Supervisor
        /    |    Researcher Coder Reviewer
    |        |      |
  tools    tools  tools
```

Delegation is a **tool**, so the supervisor runs the ordinary Section 5 loop and decides to delegate exactly as it decides to use any other tool. A sub-agent then runs its own `execute_run` with its own system prompt, its own tools and a fresh context containing the task — not the supervisor's conversation.

Combining stays with the supervisor: the tool returns each sub-agent's output as a tool result, and the supervisor writes the final answer in its next turn. Section 6 assigns that to the supervisor, so the tool does not do it. See ADR 0013.

### Parallel execution

Several tasks in one `delegate` call run concurrently. That is why delegation is one tool taking a list rather than one tool per sub-agent — a list is what makes parallelism expressible in a single model turn.

One sub-agent failing does not lose the others' work, and cancelling the parent cancels its children (they share the parent's `RunHandle`).

### What would otherwise go wrong

| Risk | Guard |
|---|---|
| Unbounded recursion | `max_delegation_depth`, checked before any sub-agent starts |
| Self-delegation | refused by name |
| Sub-agent tokens escaping cost tracking | folded into the parent run's usage |
| Sub-agent work being invisible | `delegation_started` / `delegation_completed` on the timeline |

The last two needed `ToolContext` to gain optional `emit` and `add_usage` sinks. Only delegation uses them.

### Roles (Section 3 Phase 6)

`supervisor`, `researcher`, `coder`, `analyst`, `reviewer`, `custom` — each with its own default system prompt, because Section 6 gives every agent its own prompt rather than a role label on a shared one.

### Schema

No new Section 10 table: multi-agent is a property of `agents` (role, `can_delegate`, `max_delegation_depth`) and `runs` (`parent_run_id`, `depth`), plus two new `run_events` types.

## Step 7 — Browser agent

Five tools (Section 3 Phase 5): `browser_open`, `browser_click`, `browser_type`, `browser_extract`, `browser_screenshot`. They share one page per run, so a sequence of calls behaves like a session rather than five unrelated fetches.

### Controlled permissions (Section 7)

**Where it may go** — two checks on every navigation, and again after any click that navigates, since a permitted page can redirect anywhere:

- the same private-address policy as `url_fetch` (no loopback, no RFC1918, no `169.254.169.254`, http/https only)
- a domain allow/deny list, matched exact-host-or-subdomain so `notexample.com` does not satisfy `example.com`

**What it may do** — reading a page is a read; clicking and typing are **writes**, because both act on someone else's system.

**How long it lives** — the session is torn down when the run's stream ends, whatever the outcome, plus an idle reclaim and a cap on concurrent sessions. A failed run would otherwise leak a Chromium process.

Screenshots go into the Step 3 workspace file area and come back as a path; the filename is validated by `tools/storage.py`, so it cannot escape. The capture is taken to memory rather than to a path, because on the S3 backend there is no local file to write to.

### Costs

Chromium adds ~400MB to the runtime image, needs `shm_size: 1gb`, and runs with `--no-sandbox` (its own sandbox does not work unprivileged — the container and the navigation policy are what contain it). See ADR 0014.

## Step 8 — Production-like features

### Execution moves to the worker

```
POST /api/runs  ->  BullMQ (Redis)  ->  apps/worker  ->  agent-runtime
     202 runId                              |              (HTTP/SSE)
                                            v
                                      run_events in Postgres
                                            ^
browser  <-  GET /api/runs/:id/stream  -----+
```

The API enqueues and returns immediately; `apps/worker` executes. Clients tail `run_events` rather than proxying the runtime, so they can join late, reconnect with `Last-Event-ID`, or watch someone else's run.

This is the transport ADR 0003 planned for, and it is what makes the next part possible.

### Approvals actually gate now

Since Step 3 a gated tool call has been *refused*, because there was nowhere to ask. A run that pauses for a human cannot hold an HTTP request open — so backgrounding execution and honouring Section 7 were the same problem.

The gate sits in `ToolRegistry.execute`, **before** the tool runs, in the policy layer where every other Section 7 check already lives. There is no path from a gated definition to `tool.execute` that skips it, and it applies identically to native tools, MCP tools and delegation.

| Guard | Why |
|---|---|
| Decisions bind to `tool_call_id` | approving one call cannot authorise another |
| Deciding is conditional on `pending` | two reviewers racing cannot both decide |
| Requests expire | a paused run must not hold a worker slot forever |
| No approver means **no** | "nobody could be asked" is not approval |

### Artifacts

`create_artifact` writes a Markdown report, CSV, JSON, text or PDF into the workspace file area and registers it, so it outlives the conversation and can be downloaded. This is where Section 11's demo ends.

`artifacts.storagePath` holds a workspace-relative **key**, not a filesystem path, so the same row addresses the file whether storage is a directory or an S3 bucket. See ADR 0018.

### Scheduled tasks

`tasks` rows become BullMQ repeatable jobs, keyed by task id so re-registering replaces rather than duplicates. A schedule firing creates a run and enqueues it — the same records a manual "run now" produces.

### Section 10 is complete

`tasks` and `artifacts` were the last two. **All fifteen tables exist.** `approvals` is additional: a pending approval is queryable state with a lifecycle, not an event (the same reasoning as ADR 0004's auth tables).

## Step 9 — UI polish

The roadmap's closing line is the brief for this step:

> Build the runtime first and the polished UI around its execution events.

### Execution timeline and tool inspector (Section 12)

`components/run-timeline.tsx` renders `run_events` and nothing else — planning, tool calls, results, delegation, approvals and completion. Two things it does deliberately:

- **A tool call and its result are folded into one row.** They are two events but one thing to a person reading the run, so the inspector shows the input and the output together.
- **`message_delta` is dropped.** Hundreds of one-token events would bury everything else, and `message_completed` carries the whole reply.

The same component renders an agent run, a workflow run and a live run, because they all emit the same events.

### Memory explorer

Filter by kind, search, and see how often each memory has been recalled and how important it is. Memories are injected into an agent's context before every run, so being able to find and delete a wrong one is the only way to correct an agent that has learned something false.

### Workflow builder (Section 3 Phase 8)

React Flow, with exactly the six node types the roadmap names: agent, tool, condition, parallel, approval, end.

Each node is a thin wrapper over something that already exists — an agent node runs that agent's Section 5 loop as a child run, a tool node goes through the Section 4 registry, an approval node creates a Step 8 approval. The builder arranges capabilities rather than adding a second set.

**Workflows are deterministic**: the graph decides what happens next, not the model. So it is a separate executor from the Section 5 loop — but it emits the same `run_events`, so the timeline, the Runs list and the approval UI all work on it unchanged. See ADR 0016.

Conditions are `contains:` / `equals:` / `matches:` / `empty` and friends, not an expression language — an unrecognised test is **false**, so a workflow never takes a branch because its test was malformed.

### Where it lives

Section 12 fixes the sidebar at ten entries and Workflows is not one of them, so the builder is reached from **Automations**.

## Running it

```bash
cp .env.example .env          # set BETTER_AUTH_SECRET
pnpm install
pnpm docker:up                # postgres, redis, agent-runtime, api, web
```

This starts postgres, redis, the agent runtime, the API and the web app. Set a key for at least one gateway in `.env` before a run will work - `OPENROUTER_API_KEY`, `GROQ_API_KEY` or `GOOGLE_API_KEY`, matching the `provider` of the models you intend to use.

Or without Docker for the app processes:

```bash
pnpm docker:up                # postgres only is enough
pnpm db:migrate
pnpm dev
```

Web on `http://localhost:3000`, API on `http://localhost:4000`.

## Verification

Everything in the TypeScript half now type-checks (`pnpm -r typecheck`, 8 projects), the web app builds (`next build`, 18 routes), and the API's 33 integration tests pass against a real Postgres with the agent runtime running. The runtime's own suite is 252 tests.

### Section 11's acceptance test passes

> "Research the latest AI agent frameworks, compare them, use my knowledge base for context, and create a PDF report. Ask me before generating the final report."

Run verbatim against a live model (OpenRouter) and live embeddings (Voyage):
the Supervisor delegated research and comparison to the Research and Analyst
agents **in parallel**, asked before generating, then delegated the report to
the Writer Agent, whose `create_artifact` call **paused the run for a human
approval**. On approval it produced a 4 KB PDF artifact, downloadable as
`application/pdf`. ~28k tokens, about half a cent.

Four bugs surfaced only by running that demo:

- **A sub-agent could not use an approval-gated tool.** `_run_sub_agent` called `execute_run` without the approval gate, embeddings or retrieval, so the registry refused every gated call with "no approval gate is available". A sub-agent is a full agent and now inherits all three.
- **A sub-agent's `run_id` is composite** (`<parent>:<agent>:<iteration>`) and is not a row in `runs`, so the approvals endpoint rejected it as a non-UUID. Anything the control plane stores against a run now uses the root run id.
- **`TOOLS_DATA_DIR` was resolved against each process's cwd.** The runtime writes from `services/agent-runtime` and the API reads from `apps/api`, so artifacts landed where the API could not find them and every download 410'd. Both now resolve relative to the repository root.
- Voyage embeddings are 1024-dimensional and the schema was `vector(768)`, which needed migration 0008 — exactly the cost ADR 0011 predicted.

Three bugs that only running it could have found:

- **No run was ever recorded.** `sse-starlette` delimits frames with CRLF; the API's stream parser looked for a bare blank line, so it buffered the entire run and yielded nothing. Every run sat at `queued` with an empty timeline. The Python tests mocked the provider, so the wire between runtime and API had never been exercised.
- **`packages/config` loaded `.env` from `process.cwd()`**, so anything started from a subpackage — `pnpm db:migrate`, the worker — saw no configuration at all. It now resolves the repository root, as the Python side already did.
- Two silent-failure paths: a run whose request could not be built returned "failed" without writing that to the row, and `failUnfinished` ignored `queued`, which is the state a run dies in earliest.
- **The active workspace was only ever chosen on `/workspaces`.** It lives in `localStorage`, so a fresh browser, a cleared one, or a direct link to any inner page arrived with nothing set — and since every page is workspace-scoped, they all read "Select a workspace first" with no way to recover. Choosing a default now happens in the app layout, which wraps every page, and also replaces a stored id that is no longer in the user's list.

Two more that only the type-checker could have found:

- **`awaiting_approval` was in the SQL CHECK constraint but never in the TypeScript `RunStatus` union.** The Step 8 approval flow sets that status, so the code that pauses a run could not compile.
- The API's `tsconfig` had `rootDir: "src"` while including `test/`, so the project never compiled as a whole.

And one the tests found: the two integration suites share a database and each truncates it, so running them in parallel had them deleting each other's fixtures — passing alone, failing together. `fileParallelism` is now off.

## Decisions

Where the roadmap is silent, the choice is recorded in [`decisions/`](./decisions/).
