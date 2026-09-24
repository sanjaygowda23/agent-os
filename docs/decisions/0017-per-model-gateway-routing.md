# 0017 — The model picks the gateway, not the process

- **Status:** Accepted
- **Date:** 2026-09-24
- **Step:** post-9 (Section 8: "model flexibility")

## Context

Section 8 names the LLM layer "OpenRouter / provider abstraction — Model flexibility". The first implementation read that as one gateway per process: `LLM_BASE_URL` and `OPENROUTER_API_KEY` configured the runtime, and swapping gateways meant restarting it with different values.

That satisfies "provider abstraction" but not "model flexibility". Section 13's free/low-cost strategy also pushes the other way: the cheapest model for a job is often on a different gateway from the most capable one, and a workspace wants both available at once — Groq for fast, free tool-calling, Google for a long context window, OpenRouter for breadth.

## Decision

The gateway is a property of the **model**, resolved per call.

- Every entry in `packages/llm/models.json` carries a `provider` (`openrouter`, `groq`, `google`).
- `Settings.gateway_for(provider)` maps that to a base URL and an API key, each its own environment variable.
- `OpenAICompatibleProvider` (formerly `OpenRouterProvider`) looks up `agent.model` in the catalog on each `stream_chat` and calls whichever gateway it names.

All three speak the OpenAI-compatible wire format, so one client covers them; only the base URL, the key and a few quirks differ. An unlisted model falls back to the default gateway rather than raising — the API already validates `agents.model` against the catalog, and a clear auth error beats a crash mid-run.

Two quirks are handled in the provider rather than pushed onto the caller:

- **`extra_content` round-trips.** Google's compatibility endpoint attaches a `thought_signature` to each tool call and returns **400** on the follow-up turn if it is not handed back verbatim. `ToolCall.extra_content` carries it through the loop and into `messages.tool_calls`, so it survives both the in-run turn and a replayed conversation. The runtime never reads the contents. A tool call that arrived without one sends no such key, because OpenAI and Groq reject unknown fields.
- **`maxOutputTokens` in the catalog.** When an agent sets no `max_tokens`, the catalog's cap applies. Some gateways reserve credit for the model's entire output window up front and refuse the call on a small balance (observed: OpenRouter returning 402 for a request that would have cost a fraction of a cent), so leaving it unset is not the safe default it looks like.

## Why

- A workspace can mix models from different vendors in one multi-agent run — a supervisor on one gateway, sub-agents on a cheaper one — which is the point of Section 6 meeting Section 13.
- Routing data lives in the file that already describes each model, so adding a gateway is a catalog entry plus two environment variables, not a code change.
- Only the gateways actually in use need keys; an unset key fails at the first call that needs it, naming the provider.

## Alternatives

- **One gateway per process** — the previous design. Forces a restart to change vendor, and makes a mixed multi-agent run impossible.
- **A gateway per agent row** — puts deployment configuration in user data, and every agent form would have to ask a question the user cannot answer better than the catalog can.
- **Route everything through OpenRouter** — it does proxy Groq and Google models, but at its own prices and availability, and it leaves direct free tiers unused.

## Consequences

`models.json` is now deployment-sensitive: a model listed there but served by a gateway with no key configured will fail at run time rather than at boot. The `/health` endpoint's `llmConfigured` reports on the default gateway only. Adding a gateway that is *not* OpenAI-compatible still requires a second `LLMProvider` implementation — the ABC is unchanged and that remains the seam.
