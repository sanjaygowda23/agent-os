# Agent runtime

Source of truth: roadmap Sections 4, 5 and 6.

> **Status: built (Step 2).** The loop, provider abstraction, streaming, tool-calling path, run management and cancellation are implemented. Step 3 then filled the registry; it now holds 17 tools.

## The loop (Section 5)

```
User message
  -> build context
  -> call LLM
  -> if tool call: execute tool -> append tool result -> call LLM again
  -> repeat until final response
```

The roadmap is explicit that this loop is implemented **directly**, "rather than hiding the important behavior behind a high-level framework." That is the central engineering piece of the project and the thing the architecture has to make explainable.

It lives in `executor/loop.py` as a single function meant to be read top to bottom. There is no LangChain, LlamaIndex, CrewAI or AutoGen underneath it — only an HTTP client to the model and a tool registry.

Every step emits a `StreamEvent`. Those events *are* the run's timeline: `apps/api` writes each one as a `run_events` row, and the Section 12 live timeline renders them. Nothing the loop does is invisible.

### Bounds and termination

A run always terminates visibly, in one of four ways:

| Outcome | Event | Cause |
|---|---|---|
| Answered | `run_completed` | The model replied without calling a tool |
| Gave up | `run_failed` | `agents.max_iterations` reached, or the provider failed |
| Stopped | `run_cancelled` | `POST /runs/{id}/cancel`, or the client disconnected |
| Paused | `approval_requested` | a gated tool call is waiting on a human (Step 8) |
| Crashed | `run_failed` | Any unexpected exception, caught at the loop boundary |

Cancellation is cooperative — the loop checks a flag between steps and during streaming — which is why a cancelled run still records how far it got.

### Tool failures are not run failures

A tool that raises, times out or does not exist produces a `tool_result` with `ok: false`, which is appended to the conversation as a tool message. The model gets to recover. Only a provider failure ends the run.

### Provider abstraction

`llm_provider.py` defines `LLMProvider` as an ABC; `OpenAICompatibleProvider` implements the OpenAI-compatible wire format. The loop depends on the ABC only. Section 8's "model flexibility" is served per model rather than per process: each entry in `packages/llm/models.json` names a `provider` (`openrouter`, `groq`, `google`), and `Settings.gateway_for` turns that into a base URL and key, so one run can use whichever gateway its agent's model lives on, and a multi-agent run can mix them. See ADR 0017.

Tool calls arrive as JSON fragments split across stream chunks and keyed by index; `_ToolCallAccumulator` reassembles them. Malformed arguments become a tool error fed back to the model rather than a crash.

### Cost accounting

Usage is requested from the provider (`stream_options.include_usage`) and falls back to a character-based estimate when the gateway does not report it. Cost is accumulated at **full precision** across iterations and rounded once, when the API writes `runs.estimated_cost_usd numeric(12,6)` — rounding each call and summing drifts, because a single call often costs well under $0.000001.

## Tool abstraction (Section 4)

One abstraction covers native tools, MCP tools and future plugins:

```ts
interface AgentTool {
  name: string
  description: string
  inputSchema: JSONSchema
  execute(input: unknown, context: ToolContext): Promise<unknown>
}
```

plus permissions, timeout and retry policy.

The Python side of this interface exists now, in `tools/base.py`, and `tools/registry.py` enforces the timeout and retry policy for every tool uniformly. The registry started empty in Step 2, deliberately, so that Step 3 could add tools without rewiring the loop; it now holds 17. `packages/tool-sdk` is the TypeScript counterpart, also Step 3.

`ToolContext` is deliberately narrow: run id, workspace id, agent id, iteration. No database handle, no filesystem root, no credentials — Section 7's "never expose unrestricted host access to an agent" starts at the type level.

## Multi-agent (Section 6)

```
        Supervisor
        /    |    \
Researcher Coder Reviewer
    |        |      |
  tools    tools  tools
```

Each agent has its own system prompt, tools, context and execution. The supervisor decides when to delegate **and** combines results.

Implemented as a `delegate` tool (ADR 0013): the supervisor runs the ordinary loop, a sub-agent runs its own `execute_run`, and several tasks in one call run concurrently. Bounded by `max_delegation_depth`; sub-agent tokens roll up into the parent run's cost, and delegation appears on the parent's timeline.

## Directory map (Section 9)

| Directory | Holds | Step |
|---|---|---|
| `planner/` | System prompt assembly | 2 — done |
| `executor/` | The Section 5 loop, and the run registry behind cancellation | 2 — done |
| `context/` | Context assembly for each LLM call | 2 — done |
| `tools/` | Section 4 interface + registry (done); tool implementations | 2 / 3 |
| `memory/` | Long-term + episodic memory, RAG retrieval | 4 — done |
| `mcp/` | MCP client and dynamic tool discovery | 5 — done |
| `agents/` | Agent registry, supervisor, sub-agents | 6 — done |


## Testing

`services/agent-runtime/tests/` runs with no network and no database:

- `test_loop.py` — the loop, against a scripted provider: streaming, the tool round-trip, retries, timeouts, hallucinated tools, iteration bounds, cancellation, cost accumulation.
- `test_provider.py` — the wire format, against `httpx.MockTransport`: SSE framing, tool-call fragment reassembly, parallel tool calls, usage fallback, HTTP errors.

```bash
cd services/agent-runtime && pytest
```
