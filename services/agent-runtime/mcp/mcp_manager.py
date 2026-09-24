"""Per-run MCP tool assembly (roadmap Section 3, Phase 3).

MCP servers are configured **per workspace** (`integrations`), while the native
tool registry is process-global. So a run's tool set is built by combining the
two: native tools, plus whatever this workspace's enabled servers advertise
right now.

Building it per run is what makes "dynamic tool discovery" literal — a server
that gains, loses or renames a tool is reflected on the next run with no
redeploy and nothing stored.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field

from mcp_client import McpError, McpServerConfig, McpToolSpec, discover_tools
from mcp_tool import McpTool
from tools.base import AgentTool

logger = logging.getLogger(__name__)

# Discovery happens on the critical path of a run, so a slow server must not
# hold it up indefinitely.
DISCOVERY_TIMEOUT_S = 25.0

# Discovery results are reused briefly: a chatty workspace would otherwise
# reconnect to every server on every run.
CACHE_TTL_S = 60.0


@dataclass
class ServerDiscovery:
    """What one server offered, or why it could not be asked."""

    slug: str
    name: str
    ok: bool
    tools: list[McpToolSpec] = field(default_factory=list)
    error: str | None = None


class McpToolProvider:
    """Discovers MCP tools and caches the result for a short window."""

    def __init__(self, ttl_s: float = CACHE_TTL_S) -> None:
        self._ttl_s = ttl_s
        self._cache: dict[str, tuple[float, ServerDiscovery]] = {}
        self._lock = asyncio.Lock()

    def _cache_key(self, server: McpServerConfig) -> str:
        # Keyed on the config, not just the slug: editing a server's URL or
        # command must not keep serving the old server's tools.
        return f"{server.slug}:{server.transport}:{sorted(server.config.items())!r}"

    async def _discover_one(self, server: McpServerConfig) -> ServerDiscovery:
        try:
            specs = await asyncio.wait_for(
                discover_tools(server), timeout=DISCOVERY_TIMEOUT_S
            )
            return ServerDiscovery(slug=server.slug, name=server.name, ok=True, tools=specs)

        except asyncio.TimeoutError:
            message = f"Timed out after {DISCOVERY_TIMEOUT_S:.0f}s."
            logger.warning("MCP discovery timed out for %s", server.describe())
            return ServerDiscovery(slug=server.slug, name=server.name, ok=False, error=message)

        except McpError as error:
            return ServerDiscovery(slug=server.slug, name=server.name, ok=False, error=str(error))

        except Exception as error:  # noqa: BLE001 - a broken server must not end the run
            logger.exception("MCP discovery crashed for %s", server.describe())
            return ServerDiscovery(
                slug=server.slug, name=server.name, ok=False, error=str(error)
            )

    async def discover(
        self, servers: list[McpServerConfig], *, use_cache: bool = True
    ) -> list[ServerDiscovery]:
        """Discover every server's tools, concurrently.

        One unreachable server degrades to "no tools from that server" rather
        than failing the run — the others still work, and the failure is
        reported so it can be shown in the UI.
        """
        if not servers:
            return []

        now = time.monotonic()
        results: dict[str, ServerDiscovery] = {}
        to_fetch: list[McpServerConfig] = []

        if use_cache:
            async with self._lock:
                for server in servers:
                    entry = self._cache.get(self._cache_key(server))
                    if entry and now - entry[0] < self._ttl_s:
                        results[server.slug] = entry[1]
                    else:
                        to_fetch.append(server)
        else:
            to_fetch = list(servers)

        if to_fetch:
            fetched = await asyncio.gather(
                *(self._discover_one(server) for server in to_fetch)
            )

            async with self._lock:
                for server, discovery in zip(to_fetch, fetched):
                    results[server.slug] = discovery
                    # Failures are cached too, briefly: a server that is down
                    # should not be retried on every single run.
                    self._cache[self._cache_key(server)] = (time.monotonic(), discovery)

        # Preserve the caller's ordering so the UI is stable.
        return [results[server.slug] for server in servers if server.slug in results]

    async def tools_for(self, servers: list[McpServerConfig]) -> list[AgentTool]:
        """The `AgentTool`s offered by these servers, ready to register."""
        discoveries = await self.discover(servers)
        by_slug = {server.slug: server for server in servers}

        tools: list[AgentTool] = []
        for discovery in discoveries:
            if not discovery.ok:
                continue

            server = by_slug[discovery.slug]
            tools.extend(McpTool(server, spec) for spec in discovery.tools)

        return tools

    def invalidate(self) -> None:
        self._cache.clear()


def parse_server_configs(raw: list[dict]) -> list[McpServerConfig]:
    """Build configs from the `integrations` rows the API sends."""
    servers: list[McpServerConfig] = []

    for entry in raw:
        slug = entry.get("slug")
        transport = entry.get("transport")

        if not slug or transport not in ("stdio", "sse", "http"):
            logger.warning("Skipping malformed MCP server config: %r", entry)
            continue

        servers.append(
            McpServerConfig(
                slug=slug,
                name=entry.get("name") or slug,
                transport=transport,
                config=entry.get("config") or {},
            )
        )

    return servers
