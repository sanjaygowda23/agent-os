# 0009 — DuckDuckGo HTML by default, behind a provider interface

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 3 (Tools)

## Context

Phase 2 requires web search. The roadmap names no provider, and Section 13 wants development to stay free or low cost. Every good search API (Tavily, Brave, Serper, Exa) needs a key and a card.

## Decision

`SearchProvider` is an ABC with three implementations: `DuckDuckGoProvider` (default, no key, parses the HTML endpoint), `TavilyProvider` and `BraveProvider` (both key-based). Selected by `SEARCH_PROVIDER` / `SEARCH_API_KEY`.

This is the same shape as the LLM provider abstraction Section 8 asks for, applied to search.

## Why

- The project has to be runnable by someone with no API keys at all — that is the point of Section 13.
- Scraped HTML is a fragile contract, so it sits behind an interface and can be swapped by env when a key exists, with no code change.
- Search results feed `url_fetch`, which validates every URL anyway, so a low-quality result set is a quality problem rather than a security one.

## Consequences

The default provider will break when DuckDuckGo changes its markup — that is inherent to scraping, and the parser is unit-tested against a captured fixture so the breakage is visible rather than silent. For anything beyond a demo, set `SEARCH_PROVIDER=tavily`.

Parsing is done in two passes rather than one regex: a single expression with an optional trailing snippet group never matches it, because the lazy `.*?` in front satisfies the pattern by matching nothing. The test that caught this is `test_duckduckgo_results_are_parsed_and_unwrapped`.
