# services/agent-runtime

The agent runtime (roadmap Section 8: "Agent service - Python + FastAPI"), and
the home of the Section 5 execution loop:

```
User message -> build context -> call LLM -> if tool call: execute tool
             -> append tool result -> call LLM again -> repeat until final response
```

Section 5 is explicit that this loop is implemented **directly**, "rather than
hiding the important behavior behind a high-level framework." There is no
LangChain / LlamaIndex / CrewAI here, and there should not be. The loop is
`executor/loop.py`, and it is meant to be read top to bottom.

## Layout (Section 9)

| Path | Holds | Step |
|---|---|---|
| `main.py` | FastAPI app: `POST /runs` (SSE), `POST /runs/{id}/cancel` | 2 |
| `llm_provider.py` | Provider abstraction + OpenRouter client | 2 |
| `catalog.py` | Model catalog, shared with `packages/llm/models.json` | 2 |
| `schemas.py` | Request/response and stream-event models | 2 |
| `planner/` | System prompt assembly | 2 |
| `context/` | Context built for each LLM call | 2 |
| `executor/` | The loop, and the run registry behind cancellation | 2 |
| `tools/` | Tool interface and registry (Section 4) | 2 (interface), 3 (tools) |
| `memory/` | Long-term + episodic memory, RAG retrieval | 4 |
| `mcp/` | MCP client and dynamic tool discovery | 5 |
| `agents/` | Agent registry, supervisor, sub-agents | 6 |

## It holds no database connection

The runtime is stateless. It receives everything it needs in the request and
streams events back; `apps/api` persists `runs`, `messages` and `run_events`.
See `docs/decisions/0005-runtime-persistence-boundary.md`.

## Running it

```bash
cd services/agent-runtime
python -m venv .venv && . .venv/bin/activate    # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
uvicorn main:app --reload --port 8000
```

Needs `OPENROUTER_API_KEY` in the repo-root `.env`.

```bash
pytest
```
