# Running locally

Day-to-day instructions for running the stack from source, with each service in
its own terminal.

The README's _Getting started_ is the short path and runs everything in Docker.
This is the longer one, for when you are actually working on the code: services
reload on save, and each terminal shows only its own logs — which matters,
because when a run misbehaves the worker terminal usually says why.

## What has to be running

Five things. Four of them are yours; the fifth is Docker.

|                        | What it does                                             | Port |
| ---------------------- | -------------------------------------------------------- | ---- |
| PostgreSQL             | Everything is stored here, including the event timeline  | 5432 |
| Redis                  | The run queue                                            | 6379 |
| Agent runtime (Python) | The Section 5 execution loop, tools, browser, MCP        | 8000 |
| API (Fastify)          | Control plane, auth, the SSE stream the UI reads         | 4000 |
| Worker                 | **Executes runs.** Without it every run sits at `queued` | —    |
| Web (Next.js)          | The console and the public site                          | 3000 |

The ports above are the defaults. Yours come from `.env` — check `POSTGRES_PORT`
and `DATABASE_URL` if a connection is refused.

## First time only

```bash
cp .env.example .env
pnpm install
```

Then edit `.env`:

- `BETTER_AUTH_SECRET` — any 32-byte random string (`openssl rand -base64 32`)
- a key for at least one LLM gateway. Each model in `packages/llm/models.json`
  names the gateway that serves it, so they coexist and only the ones you
  actually use need a key:
  - `OPENROUTER_API_KEY` — https://openrouter.ai/keys
  - `GROQ_API_KEY` — https://console.groq.com/keys (free tier, fast)
  - `GOOGLE_API_KEY` — https://aistudio.google.com/apikey (free tier)

The Python runtime has its own environment:

```bash
cd services/agent-runtime
python -m venv .venv
. .venv/Scripts/activate      # macOS/Linux: . .venv/bin/activate
pip install -e ".[dev]"
playwright install chromium   # only if you want the browser tools
```

## Every time

### 1. Database and queue

Start Docker Desktop first and wait for it to settle, then:

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d postgres redis
```

Check both report healthy before going on:

```bash
docker ps --format "{{.Names}}\t{{.Status}}"
```

They are set to `restart: unless-stopped`, so after a reboot they usually come
back by themselves once Docker starts.

### 2. Migrations

Only needed after pulling schema changes; the API also applies them on boot.

```bash
pnpm db:migrate
```

`No pending migrations.` is the good outcome.

### 3. The four services, one terminal each

**Terminal 1 — agent runtime**

```bash
cd services/agent-runtime
.venv/Scripts/python.exe -m uvicorn main:app --port 8000 --host 127.0.0.1
```

Add `--reload` while editing Python; leave it off otherwise, since a reload
mid-run drops the run.

**Terminal 2 — API**

```bash
cd apps/api
node_modules/.bin/tsx watch src/server.ts
```

**Terminal 3 — worker**

```bash
cd apps/worker
node_modules/.bin/tsx watch src/main.ts
```

**Terminal 4 — web**

```bash
cd apps/web
node_modules/.bin/next dev --port 3000
```

### 4. Check it came up

```bash
curl http://localhost:4000/health/ready
```

```json
{ "status": "ok", "database": "ok", "agentRuntime": "ok" }
```

That one call covers the database and the runtime. Then open
http://localhost:3000.

`curl http://localhost:4000` returning 404 is normal — the API has no route at
the root. The health endpoint is the signal.

## Stopping

`Ctrl+C` in each terminal, then:

```bash
docker compose -f infrastructure/docker/docker-compose.yml stop postgres redis
```

Use `down` instead of `stop` only if you want the containers removed; the named
volumes keep your data either way.

## Things that will catch you out

**`pnpm` may not be on PATH.** On a machine where it is not installed —
`corepack pnpm` can also fail with a keyid signature error — prefix every
command: `npx --yes pnpm@9.12.0 db:migrate`. That is also why the service
commands above call `node_modules/.bin/tsx` directly rather than going through
a package script.

**A run stuck on `queued` means the worker is not running.** Runs execute in
`apps/worker`, not in the request. Check terminal 3 before debugging anything
else.

**Port collisions.** If something else already uses 5432 or 6379, set
`POSTGRES_PORT` in `.env` _and_ the port inside `DATABASE_URL` — both, or the
app will point at the old one.

**Never run `next build` while `next dev` is serving.** They share `.next`; the
build overwrites what the dev server is reading and every route 404s until you
restart it.

**Code execution needs a reachable Docker daemon,** and there is no unsandboxed
fallback — the tool fails instead. Browser tools need Chromium
(`playwright install chromium`).

**Model calls cost real money.** Groq and Google have free tiers; prefer those
for repeated testing.

## Tests

```bash
# Agent runtime — no network, no database
cd services/agent-runtime && .venv/Scripts/python.exe -m pytest -q

# Everything else
pnpm test
```

The API's integration tests need a real PostgreSQL and skip without one. Turbo
does not forward `TEST_DATABASE_URL`, so run them directly:

```bash
docker exec agent-os-postgres psql -U agentos -c 'CREATE DATABASE agentos_test'

cd apps/api
TEST_DATABASE_URL=postgresql://agentos:agentos@localhost:5432/agentos_test npx vitest run
```

Four of them also exercise the tool catalogue, so the agent runtime must be up.

## Connecting a database client

Point pgAdmin, DBeaver or `psql` at the container:

| Field           | Value                                         |
| --------------- | --------------------------------------------- |
| Host            | `localhost`                                   |
| Port            | `POSTGRES_PORT` from `.env` (5432 by default) |
| Database        | `agentos`                                     |
| User / password | `agentos` / `agentos`                         |

Those credentials are the compose defaults and are fine locally. Change them
before anything is reachable beyond your own machine.
