 # agent-os — Build Prompt

> **How to use:** Keep the roadmap PDF in your workspace (e.g. `docs/agentic-application-roadmap.pdf`) and make sure it is in the agent's context — in VS Code, add it with `@` in the chat input, or open it in a tab before sending. Then paste everything below the line into the chat.
>
> Lines tagged `[ADDED]` are **not** from the PDF. They are safe to delete; nothing else depends on them except the checkpoint rule (see the note at the end).

---

You are building a project called "agent-os" exactly as specified in the roadmap PDF in this workspace, "Agentic Application – Interview Project Roadmap." Read it before you begin. The PDF is the single source of truth. Do not substitute technologies, rename things, skip features, or add features that are not in it.

## Hard rules

1. Use exactly the stack in Section 8: Next.js + TypeScript, Tailwind CSS + shadcn/ui, React Query + Zustand, React Flow, Node.js + Fastify, Python + FastAPI (agent service), PostgreSQL, pgvector, Redis + BullMQ, Playwright, MCP SDK, Cloudflare R2, Better Auth, Docker, OpenRouter behind a provider abstraction.

2. Use exactly the repository structure in Section 9: `apps/{web,api,worker}`, `services/agent-runtime/{planner,executor,memory,context,tools,mcp,agents}`, `packages/{types,database,llm,tool-sdk,config}`, `infrastructure/{docker,migrations}`, `docs/{architecture.md,agent-runtime.md,security.md,decisions/}`.

3. Create every table in Section 10: `users`, `workspaces`, `workspace_members`, `agents`, `agent_tools`, `conversations`, `messages`, `runs`, `run_events`, `memories`, `documents`, `chunks`, `integrations`, `tasks`, `artifacts`.

   `[ADDED]` Scope every workspace-owned table by `workspace_id`. The PDF calls workspaces the "multi-tenant workspace boundary" (Section 10) and lists multi-tenancy as a talking point (Section 15); per-table scoping is how that is enforced.

4. Implement the agent loop from Section 5 directly: build context → call LLM → if tool call, execute tool → append result → call LLM again → repeat until final response. The PDF requires implementing this loop directly "rather than hiding the important behavior behind a high-level framework."

   `[ADDED]` Concretely, this rules out LangChain, LlamaIndex, CrewAI, AutoGen, Semantic Kernel, and similar orchestration frameworks. Raw provider SDKs and HTTP clients are fine.

5. All tools (native, MCP, future plugins) share one abstraction as in Section 4: name, description, JSON Schema input, `execute(input, context)`, permissions, timeout, retry policy.

6. Follow every security rule in Section 7: separate read operations from destructive/write operations; require approval for sensitive actions such as deleting files or sending messages; run code execution in isolated Docker containers with CPU, memory, network and time limits; apply tool-level allow/deny policies; never expose unrestricted host access to an agent.

7. Multi-agent (Section 6): each agent has its own system prompt, tools, context and execution. The supervisor decides when to delegate **and** combines the results of its sub-agents.

8. Respect Section 14 (Scope Control): no dozens of messaging integrations, no mobile app, no billing or enterprise SSO, no Kubernetes cluster, no custom LLM training, no custom vector database or browser engine, no 100 integrations — make a small set reliable.

9. Target the deployment choices in Section 13 so the project stays free/low-cost: OpenRouter or free/trial models for the LLM, a local/free embedding model, Neon or Supabase Postgres, Upstash Redis, Cloudflare R2, Vercel for the frontend, a free-tier host or small VPS for the backend, Docker for local execution. Keep all of these swappable via environment config rather than hardcoded.

10. Where the PDF is silent (e.g. ORM choice, or how `apps/worker` communicates with the Python `agent-runtime` service), choose the simplest option that fits the stack and record it as a short ADR in `docs/decisions/`. Never let such a choice contradict the PDF.

## Build order

Follow Section 16, one step at a time.

**Note on ordering:** Section 3 lists the Browser Agent as Phase 5, but Section 16's build order omits it and also moves MCP after Memory/RAG. Section 16 governs sequencing; the browser agent is inserted as Step 7 below so no PDF feature is dropped.

1. **Foundation** — Next.js, Fastify, PostgreSQL, auth, workspace.
2. **Agent runtime** — LLM abstraction, agent loop, streaming, tool calls, run management, run cancellation, token and estimated cost tracking. (Phase 1)
3. **Tools** — standard tool interface, web search, URL fetch, file read/write/list/search, calculator and data processing, code execution, plus permissions, timeouts and retry policies. (Phase 2)
4. **Memory / RAG** — PDF, DOCX, TXT, Markdown and CSV uploads; extraction and cleaning; chunking; embeddings; pgvector search; knowledge-search tool; long-term memory; episodic memory for previous task executions. (Phase 4)
5. **MCP** — client, dynamic tool discovery, MCP tool execution, configurable MCP servers, example integration such as GitHub, filesystem or PostgreSQL. (Phase 3)
6. **Multi-agent** — agent registry, supervisor agent, sub-agent spawning, researcher/coder/analyst/reviewer roles, parallel execution, agent-to-agent result passing. (Phase 6)
7. **Browser agent** — Playwright-based browser tool with open URL, click, type, extract and screenshot, and browser task execution under controlled permissions. (Phase 5)
8. **Production-like features** — Redis + BullMQ background jobs, scheduled/cron tasks, human-in-the-loop approvals, sandboxed code execution, execution logs and observability, artifacts (reports, CSVs, PDFs), real-time run timeline. (Phase 7)
9. **UI polish** — execution timeline, tool inspector, memory explorer, and the React Flow workflow builder with agent, tool, condition, parallel, approval and end nodes, plus save and execute. (Phase 8)

## UI requirements (Section 12)

- **Sidebar:** Agents, Conversations, Tasks, Tools, Integrations, Knowledge, Files, Runs, Automations, Settings.
- **Agent page tabs:** Chat, Runs, Tools, Memory, Settings.
- A live execution timeline showing planning, tool calls, results, approvals and completion.
- A tool inspector showing input and output for every tool call.
- An agent configuration page for prompts, models, tools and permissions.

Every run must write `run_events` (planning, tool calls, results, approvals, completion). Per the PDF's final takeaway, build the runtime first and the polished UI around its execution events.

## Working method

`[ADDED]` — process only, not from the PDF:

- Before writing code for a step, list the files you will create and how they map to PDF sections.
- After each step: confirm it runs locally via Docker Compose, add tests for the core logic, update the relevant file in `docs/`, and give me a checklist of which PDF items that step completed.
- **STOP after each step and wait for my approval before starting the next one.**

## Final acceptance test (Section 11)

The project is done when this works end to end:

> "Research the latest AI agent frameworks, compare them, use my knowledge base for context, and create a PDF report. Ask me before generating the final report."

Flow: Supervisor → Research Agent → Web Search → RAG Search → Analyst Agent → compare findings → Human Approval → Writer Agent → PDF Generator → Artifact.

This must demonstrate tool calling, RAG, multi-agent delegation, human approval, artifact generation, background execution and observability, all visible in the live run timeline.

---

Start with Step 1 (Foundation). Show me your file plan for Step 1 first, then build it.

---

## Note if you delete the `[ADDED]` sections

The working-method block is what keeps the agent from attempting all nine steps in one pass. If you remove it, replace it with some other checkpoint instruction, even just: *"Build one step at a time and wait for my approval between steps."*
