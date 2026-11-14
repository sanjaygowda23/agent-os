# agent-os

An AI agent workspace: create autonomous agents, connect tools and integrations, upload knowledge, run multi-step tasks, delegate to sub-agents, schedule automations, and inspect execution in real time.

Built to the specification in `agentic_application_interview_roadmap-1.pdf` (_Agentic Application – Interview Project Roadmap_). That document is the single source of truth; section references throughout the codebase point back to it.

> **Core principle (Section 1):** the model decides, the runtime executes, tools interact with the outside world, memory provides context, policies control what is allowed, and workers handle long-running execution.

## Status

**All nine steps of the Section 16 build order are complete.**

1. **Foundation** — Next.js, Fastify, PostgreSQL, Better Auth, workspaces.
2. **Agent runtime** — the Section 5 execution loop in Python, LLM provider abstraction, streaming, tool calling, run management, run cancellation, token and estimated cost tracking.
3. **Tools** — web search, URL fetch, file read/write/list/search, calculator, data processing and Docker-sandboxed code execution, behind one tool interface with permissions, timeouts and retry policies.
4. **Memory / RAG** — PDF/DOCX/TXT/Markdown/CSV uploads, extraction and cleaning, chunking, embeddings, pgvector search, a knowledge-search tool, plus long-term and episodic memory.
5. **MCP** — client, dynamic tool discovery, MCP tool execution and configurable servers, all through the same tool interface as native tools.
6. **Multi-agent** — agent registry, supervisor, sub-agent spawning, researcher/coder/analyst/reviewer roles, parallel execution and agent-to-agent result passing.
7. **Browser agent** — Playwright tools for open, click, type, extract and screenshot, under domain and address policy.
8. **Production-like features** — Redis + BullMQ background execution, scheduled tasks, human-in-the-loop approvals, artifacts (reports, CSVs, PDFs) and a real-time run timeline.
9. **UI polish** — execution timeline, tool inspector, memory explorer, and the React Flow workflow builder with agent, tool, condition, parallel, approval and end nodes.

See [`docs/architecture.md`](docs/architecture.md) for the build status table, [`docs/agent-runtime.md`](docs/agent-runtime.md) for the loop, and [`docs/security.md`](docs/security.md) for how Section 7 is enforced.

> **Redis is required.** Runs execute in `apps/worker`, so nothing runs without the queue.
>
> **Code execution needs a reachable Docker daemon.** There is no unsandboxed fallback — the tool fails instead.
>
> **Browser tools need Chromium.** Run `playwright install chromium` in the runtime, or use the Docker image, which bundles it.
>
> **RAG needs an embedding model.** Any OpenAI-compatible `/embeddings` endpoint works — Voyage, a local Ollama, or a hosted provider — set through `EMBEDDING_BASE_URL`, `EMBEDDING_MODEL` and `EMBEDDING_API_KEY`. Its output width must match `EMBEDDING_DIM` and the `vector(N)` columns; changing it is a migration. Set `INTERNAL_API_TOKEN` too, or retrieval is refused.

## Verification

| Check                                        | Status                                  |
| -------------------------------------------- | --------------------------------------- |
| `pnpm -r typecheck` (8 projects)             | passes                                  |
| `next build` (24 routes)                     | passes                                  |
| `tsc -p tsconfig.build.json` (API)           | passes                                  |
| API tests, against Postgres + a live runtime | 46 passing                              |
| Agent runtime tests                          | 330 passing                             |
| Migrations 0001–0008 on a clean database     | apply cleanly; all 15 Section 10 tables |

The API's integration tests need a database and skip without one:

```bash
docker run -d --name agentos-testdb -p 55433:5432   -e POSTGRES_USER=agentos -e POSTGRES_PASSWORD=agentos -e POSTGRES_DB=agentos_test   pgvector/pgvector:pg16

TEST_DATABASE_URL=postgresql://agentos:agentos@localhost:55433/agentos_test pnpm test
```

Four of them also exercise the tool catalogue, so they need `services/agent-runtime` running.

**Section 11's acceptance test passes.** Run verbatim against a live gateway and Voyage: supervisor → research + analyst in parallel → asked before generating → writer agent → human approval → PDF artifact, downloadable.

Every model in the catalog was checked live against its own gateway — OpenRouter, Groq and Google — each completing a full tool-calling loop through the running runtime.

**Not verified:** deployment to the Section 13 targets, and Cloudflare R2 for artifact storage (they are written to the local workspace sandbox instead).

## Stack (Section 8)

| Layer          | Technology                                                                 |
| -------------- | -------------------------------------------------------------------------- |
| Frontend       | Next.js + TypeScript                                                       |
| UI             | Tailwind CSS + shadcn/ui                                                   |
| State/Data     | React Query + Zustand                                                      |
| Workflow UI    | React Flow                                                                 |
| API            | Node.js + Fastify                                                          |
| Agent service  | Python + FastAPI                                                           |
| Database       | PostgreSQL                                                                 |
| Vector search  | pgvector                                                                   |
| Queue          | Redis + BullMQ                                                             |
| Browser        | Playwright                                                                 |
| MCP            | MCP SDK                                                                    |
| Object storage | Cloudflare R2                                                              |
| Auth           | Better Auth                                                                |
| Containers     | Docker                                                                     |
| LLM gateway    | OpenRouter / provider abstraction (also Groq and Google, chosen per model) |

Every deployment target from Section 13 is selected through environment variables (`packages/config`), never hardcoded.

## Getting started

Requires Node 20+, pnpm 9+ and Docker.

```bash
cp .env.example .env
# set BETTER_AUTH_SECRET:  openssl rand -base64 32
# set a key for at least one LLM gateway. Each model in packages/llm/models.json
# names the gateway that serves it, so they coexist and only the ones you use
# need a key:
#   OPENROUTER_API_KEY:  https://openrouter.ai/keys
#   GROQ_API_KEY:        https://console.groq.com/keys
#   GOOGLE_API_KEY:      https://aistudio.google.com/apikey

pnpm install
pnpm docker:up      # postgres, redis, agent-runtime, api, web
```

Already running PostgreSQL on 5432? Set `POSTGRES_PORT` in `.env` to a free port and update the port in `DATABASE_URL` to match.

- Web: http://localhost:3000
- API: http://localhost:4000
- Agent runtime: http://localhost:8000
- Health: http://localhost:4000/health/ready

The API applies pending migrations on boot. To run them by hand:

```bash
pnpm db:migrate
```

Working on the code rather than just running it? [`docs/running-locally.md`](docs/running-locally.md) covers each service in its own terminal, with the failure modes worth knowing in advance.

### Running the apps outside Docker

```bash
pnpm docker:up      # postgres is enough
pnpm db:migrate
pnpm dev
```

## Tests

```bash
pnpm test
```

Unit tests run anywhere. The API's integration tests need a real PostgreSQL and are skipped unless `TEST_DATABASE_URL` is set:

```bash
docker compose -f infrastructure/docker/docker-compose.yml exec postgres \
  psql -U agentos -c 'CREATE DATABASE agentos_test'

TEST_DATABASE_URL=postgresql://agentos:agentos@localhost:5432/agentos_test pnpm test
```

The agent runtime has its own suite, which needs neither network nor database:

```bash
cd services/agent-runtime
python -m venv .venv && . .venv/Scripts/activate   # macOS/Linux: . .venv/bin/activate
pip install -e ".[dev]"
pytest
```

## Layout (Section 9)

```
apps/
  web/                  Next.js
  api/                  Fastify control plane
  worker/               background agent workers
services/
  agent-runtime/        Python + FastAPI
    planner/ executor/ memory/ context/ tools/ mcp/ agents/
packages/
  types/ database/ llm/ tool-sdk/ config/
infrastructure/
  docker/ migrations/
docs/
  architecture.md agent-runtime.md security.md decisions/
```

## Documentation

- [Running locally](docs/running-locally.md)
- [Architecture](docs/architecture.md)
- [Agent runtime](docs/agent-runtime.md)
- [Security](docs/security.md)
- [Decisions](docs/decisions/)
