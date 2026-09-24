# 0006 — `packages/llm` is the shared catalog; the runtime owns provider calls

- **Status:** Accepted
- **Date:** 2026-09-22
- **Step:** 2 (Agent runtime)

## Context

Section 9 lists `packages/llm` among the TypeScript packages. Section 8 names the LLM gateway as "OpenRouter / provider abstraction" and puts the agent service in Python. Section 9 also puts `executor/` — the Section 5 loop — inside `services/agent-runtime`.

So the repository structure asks for a TypeScript `llm` package while the code that actually calls the model is Python. Implementing the provider twice would guarantee the two drift.

## Decision

Split by responsibility, not by language:

- **`packages/llm`** owns the **model catalog**: which models exist, their context windows, whether they support tool calling, and their prices. Plus the cost arithmetic the Node side needs (`estimateCostUsd`).
- **`services/agent-runtime/llm_provider.py`** owns the **provider calls**: streaming chat completions, tool-call assembly, usage extraction. It sits behind an `LLMProvider` ABC, so the gateway is swappable as Section 8 requires.
- **`packages/llm/models.json`** is read by both — imported by the TypeScript package, loaded by `services/agent-runtime/catalog.py`. One file, one truth.

The Python client lives as a module at the service root rather than in a new directory, so the Section 9 layout of `agent-runtime` is untouched.

## Why

- Token counts and prices appearing in two hand-maintained lists is a guaranteed inconsistency; a shared JSON file costs nothing and removes the class of bug.
- The API genuinely needs the catalog — it validates `agents.model` on write and serves `/api/models` to the UI — but it does not need an LLM client.
- Keeping the provider next to the loop means the streaming and tool-call code is read alongside the thing that consumes it, which is what Section 5 asks for.

## Alternatives

- **Duplicate the provider in TypeScript** — two implementations of streaming and tool-call assembly, diverging quietly.
- **Move the loop to TypeScript** — contradicts Section 9, which places `executor/` in `services/agent-runtime`.
- **Fetch the catalog from OpenRouter at runtime** — a network dependency on a path that must work offline for tests, and no pricing stability.

## Consequences

`packages/llm` does not export a client, which is mildly surprising for its name; the module header says so. The Docker image for the runtime copies `packages/llm/models.json` explicitly (`infrastructure/docker/Dockerfile.runtime`), so the shared path must survive any future restructuring.
