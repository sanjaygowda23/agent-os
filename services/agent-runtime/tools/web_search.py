"""Web search (roadmap Section 3, Phase 2: "Web search and URL fetching").

The roadmap names no search provider, and Section 13 wants development to stay
free, so the default backend is DuckDuckGo's HTML endpoint, which needs no API
key. Tavily and Brave are selectable by environment for better results once a
key exists - the same provider-abstraction pattern Section 8 asks for around
the LLM. See docs/decisions/0009-search-provider.md.
"""

from __future__ import annotations

import re
from abc import ABC, abstractmethod
from html import unescape
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx

from config import Settings, get_settings
from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError

# Matched in two passes rather than one expression. A single regex with an
# optional trailing snippet group never matches it: the lazy `.*?` in front
# satisfies the pattern by matching nothing, so the optional group is skipped.
_RESULT_LINK = re.compile(
    r'<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="(?P<href>[^"]+)"[^>]*>(?P<title>.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)
_SNIPPET = re.compile(
    r'<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>(?P<snippet>.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)
_TAG = re.compile(r"<[^>]+>")


def _clean(fragment: str | None) -> str:
    if not fragment:
        return ""
    return unescape(_TAG.sub("", fragment)).strip()


def _unwrap_duckduckgo(href: str) -> str:
    """DuckDuckGo wraps results as /l/?uddg=<encoded target>."""
    if "uddg=" not in href:
        return href

    query = parse_qs(urlparse(href).query)
    target = query.get("uddg")
    return target[0] if target else href


class SearchProvider(ABC):
    @abstractmethod
    async def search(self, query: str, limit: int) -> list[dict[str, str]]:
        """Return [{title, url, snippet}]."""


class DuckDuckGoProvider(SearchProvider):
    """No API key. Parses the HTML endpoint, so it is best-effort by nature."""

    ENDPOINT = "https://html.duckduckgo.com/html/"

    async def search(self, query: str, limit: int) -> list[dict[str, str]]:
        async with httpx.AsyncClient(timeout=20.0) as client:
            try:
                response = await client.post(
                    self.ENDPOINT,
                    data={"q": query},
                    headers={
                        "User-Agent": (
                            "Mozilla/5.0 (compatible; agent-os/0.1; +https://github.com/agent-os)"
                        )
                    },
                )
                response.raise_for_status()
            except httpx.HTTPError as error:
                raise ToolError(f"Search request failed: {error}") from error

        return self._parse(response.text, limit)

    @staticmethod
    def _parse(html: str, limit: int) -> list[dict[str, str]]:
        results: list[dict[str, str]] = []
        links = list(_RESULT_LINK.finditer(html))

        for index, match in enumerate(links):
            url = _unwrap_duckduckgo(unescape(match.group("href")))
            if not url.startswith("http"):
                continue

            # The snippet belongs to this result only if it appears before the
            # next result's link.
            end = links[index + 1].start() if index + 1 < len(links) else len(html)
            snippet_match = _SNIPPET.search(html, match.end(), end)

            results.append(
                {
                    "title": _clean(match.group("title")),
                    "url": url,
                    "snippet": _clean(snippet_match.group("snippet")) if snippet_match else "",
                }
            )

            if len(results) >= limit:
                break

        return results


class TavilyProvider(SearchProvider):
    ENDPOINT = "https://api.tavily.com/search"

    def __init__(self, api_key: str) -> None:
        self._api_key = api_key

    async def search(self, query: str, limit: int) -> list[dict[str, str]]:
        async with httpx.AsyncClient(timeout=20.0) as client:
            try:
                response = await client.post(
                    self.ENDPOINT,
                    json={"api_key": self._api_key, "query": query, "max_results": limit},
                )
                response.raise_for_status()
                payload = response.json()
            except httpx.HTTPError as error:
                raise ToolError(f"Search request failed: {error}") from error

        return [
            {
                "title": item.get("title", ""),
                "url": item.get("url", ""),
                "snippet": item.get("content", ""),
            }
            for item in payload.get("results", [])[:limit]
        ]


class BraveProvider(SearchProvider):
    ENDPOINT = "https://api.search.brave.com/res/v1/web/search"

    def __init__(self, api_key: str) -> None:
        self._api_key = api_key

    async def search(self, query: str, limit: int) -> list[dict[str, str]]:
        async with httpx.AsyncClient(timeout=20.0) as client:
            try:
                response = await client.get(
                    self.ENDPOINT,
                    params={"q": query, "count": limit},
                    headers={"X-Subscription-Token": self._api_key, "Accept": "application/json"},
                )
                response.raise_for_status()
                payload = response.json()
            except httpx.HTTPError as error:
                raise ToolError(f"Search request failed: {error}") from error

        return [
            {
                "title": item.get("title", ""),
                "url": item.get("url", ""),
                "snippet": item.get("description", ""),
            }
            for item in payload.get("web", {}).get("results", [])[:limit]
        ]


def build_provider(settings: Settings) -> SearchProvider:
    name = settings.search_provider.lower()

    if name == "tavily":
        if not settings.search_api_key:
            raise ToolError("SEARCH_API_KEY is required for the Tavily provider.")
        return TavilyProvider(settings.search_api_key)

    if name == "brave":
        if not settings.search_api_key:
            raise ToolError("SEARCH_API_KEY is required for the Brave provider.")
        return BraveProvider(settings.search_api_key)

    if name == "duckduckgo":
        return DuckDuckGoProvider()

    raise ToolError(f"Unknown search provider: {settings.search_provider}")


class WebSearchTool(AgentTool):
    name = "web_search"
    description = (
        "Search the web and return titles, URLs and snippets. "
        "Use url_fetch afterwards to read a result in full."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "What to search for."},
            "limit": {
                "type": "integer",
                "description": "Maximum results to return. Defaults to 5.",
            },
        },
        "required": ["query"],
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 30_000

    def __init__(self, provider: SearchProvider | None = None) -> None:
        self._provider = provider

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        query = (input.get("query") or "").strip()
        if not query:
            raise ToolError("`query` is required.")

        settings = get_settings()
        limit = input.get("limit") or settings.search_max_results
        if not isinstance(limit, int) or limit < 1:
            raise ToolError("`limit` must be a positive integer.")
        limit = min(limit, 20)

        provider = self._provider or build_provider(settings)
        results = await provider.search(query, limit)

        return {
            "query": query,
            "provider": settings.search_provider if self._provider is None else "custom",
            "results": results,
            "count": len(results),
        }
