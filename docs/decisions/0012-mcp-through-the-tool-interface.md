# 0012 — MCP tools enter through the existing tool interface

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 5 (MCP)

## Context

Section 4 is explicit:

> Use one abstraction for native tools, MCP tools and future plugins.

Section 3 Phase 3 adds an MCP client, dynamic tool discovery, MCP tool execution and configurable MCP servers. The easy mistake is a parallel path — an "MCP executor" beside the native registry — which would mean Section 7's allow/deny, read/write split and approval gating all had to be re-implemented, and would drift.

## Decision

`McpTool` **is** an `AgentTool`. A discovered tool is wrapped and registered, and from that point the loop, the registry, the timeout, the retry policy and every Section 7 check treat it exactly like `calculator`.

Three consequences of that choice:

**Names are namespaced.** `mcp__<server-slug>__<tool>`. Two servers both offering `search` cannot collide, an MCP tool is visibly distinct wherever it appears, and `agent_tools` rows address them like any other tool.

**Registries compose, they do not mutate.** MCP servers are configured per workspace (`integrations`) while the native registry is process-global. `ToolRegistry.with_tools()` returns a *new* registry per run, so one workspace's MCP tools can never leak into another's run. A discovered tool whose name collides with a native one is dropped rather than shadowing it.

**Discovery is live, never stored.** The `integrations` row holds the connection; the tool list is read at connect time. That is what makes Phase 3's "dynamic tool discovery" literal — a server that gains or renames a tool is reflected on the next run, with no redeploy and no migration. Results are cached for 60s so a chatty workspace does not reconnect on every run.

## Read vs. write for a remote tool

Section 7 needs each tool classified, and MCP has no mandatory signal. Two sources, in order:

1. **`ToolAnnotations`** (`readOnlyHint`, `destructiveHint`) when the server provides them — a direct, machine-readable answer.
2. **A name and description heuristic** otherwise, biased toward `write`. Misclassifying a write tool as read-only is the dangerous direction; a false `write` only means an operator has to opt in.

Either way it is a *default*. The operator's `agent_tools` policy is what the registry enforces, and it cannot loosen a tool below its declared mode.

## The `mcp/` directory shadows the SDK

Section 9 puts this code at `services/agent-runtime/mcp/`, which is exactly the name of the SDK's own top-level package. Verified behaviour: a regular package earlier on `sys.path` wins, so an `__init__.py` there makes the SDK unreachable; without one, the SDK wins and our modules are unreachable under that name.

Resolution: the directory stays where Section 9 wants it, has no `__init__.py`, and its modules are named `mcp_client`, `mcp_tool` and `mcp_manager`, reachable by putting the directory itself on the path (one bootstrap in `config.py`). Both import cleanly, and the Section 9 layout is unchanged.

## Security

An MCP server is **untrusted code with a trusted-looking interface**, and two things follow.

A `stdio` server spawns a process on the agent runtime host with operator-supplied command, args and env. That is arbitrary code execution by design, so configuring an integration requires the `admin` role.

A server's tool *descriptions* go into the model's prompt, and its results come back as tool results. Both are attacker-controlled text if the server is hostile or compromised — a prompt-injection surface that native tools do not have. The `agent_tools` allowlist is the mitigation: a tool is only offered to a model after an operator assigns it. Recorded in `docs/security.md`.

Credentials live in `config.env` / `config.headers`. They are stored as given and **redacted on the way out** — the UI can edit them without ever receiving them back. They are not encrypted at rest; that is noted as a known weakness rather than solved, because Section 14 warns against over-building.

## Consequences

- Discovery is on the critical path of a run. It is concurrent across servers and bounded at 25s, and a server that cannot be reached yields no tools rather than failing the run — the others still work.
- `sse`/`http` transports are accepted but only `stdio` is exercised end to end by the tests, because that is what the example servers in Phase 3 use.
- The SDK is 2.x, where `Tool.inputSchema` became `Tool.input_schema`. Both are read, so either version works; a missed rename there silently produces an empty schema and a tool the model cannot pass arguments to, which is how the tests caught it.
