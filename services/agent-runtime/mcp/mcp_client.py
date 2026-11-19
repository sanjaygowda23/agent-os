"""MCP client (roadmap Section 3 Phase 3; Section 8: "MCP SDK").

Wraps the official SDK in the two operations the runtime needs:

- **discover** - connect, `tools/list`, disconnect. Backs "dynamic tool
  discovery": what a server offers is read at connect time, never stored, so a
  server that gains or loses a tool is reflected on the next connection.
- **call** - connect, `tools/call`, disconnect.

Connections are made per operation rather than pooled. An MCP server is an
external process or endpoint that can die, hang or be restarted between runs,
and a stale pooled session fails in ways that are hard to attribute. Reconnect
cost is small next to the LLM call that triggered the tool.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Literal

from mcp import ClientSession, StdioServerParameters
from mcp.client.sse import sse_client
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import create_mcp_http_client, streamable_http_client

logger = logging.getLogger(__name__)

Transport = Literal["stdio", "sse", "http"]

# A server that will not answer within this is treated as down; without it a
# hung server would hold a run open until the tool's own timeout.
CONNECT_TIMEOUT_S = 20.0


class McpError(RuntimeError):
    """The server could not be reached, or refused the request."""


@dataclass
class McpServerConfig:
    """One configured server, as stored in `integrations`."""

    slug: str
    name: str
    transport: Transport
    # stdio: {command, args, env}   sse/http: {url, headers}
    config: dict[str, Any] = field(default_factory=dict)

    def describe(self) -> str:
        if self.transport == "stdio":
            return f"{self.slug} (stdio: {self.config.get('command', '?')})"
        return f"{self.slug} ({self.transport}: {self.config.get('url', '?')})"


@dataclass
class McpToolSpec:
    """A tool as advertised by a server."""

    server_slug: str
    name: str
    description: str
    input_schema: dict[str, Any]
    # MCP's optional ToolAnnotations. `read_only_hint` and `destructive_hint`
    # are a machine-readable answer to Section 7's read-vs-write question,
    # which beats guessing from the tool's name.
    read_only_hint: bool | None = None
    destructive_hint: bool | None = None

    @property
    def qualified_name(self) -> str:
        """Namespaced so two servers offering `search` cannot collide.

        Also makes an MCP tool visibly distinct from a native one wherever it
        appears - in the catalogue, in `agent_tools`, and on the run timeline.
        """
        return f"mcp__{self.server_slug}__{self.name}"


def _annotation(annotations: Any, *names: str) -> bool | None:
    """Read one ToolAnnotations hint, tolerating either naming convention."""
    if annotations is None:
        return None

    for name in names:
        value = getattr(annotations, name, None)
        if value is not None:
            return bool(value)

    return None


@asynccontextmanager
async def _session(server: McpServerConfig) -> AsyncIterator[ClientSession]:
    """Open an initialised session for one operation."""
    if server.transport == "stdio":
        command = server.config.get("command")
        if not command:
            raise McpError(f"Server '{server.slug}' has no command configured.")

        parameters = StdioServerParameters(
            command=command,
            args=list(server.config.get("args") or []),
            env=dict(server.config.get("env") or {}) or None,
        )

        async with stdio_client(parameters) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                yield session
        return

    url = server.config.get("url")
    if not url:
        raise McpError(f"Server '{server.slug}' has no url configured.")

    headers = dict(server.config.get("headers") or {})

    if server.transport == "http":
        # Streamable HTTP, which is what a hosted MCP endpoint speaks -
        # Composio's https://backend.composio.dev/v3/mcp/... among them.
        # This used to fall through to the SSE client below, so every "http"
        # integration was talking the wrong protocol and failing at connect.
        #
        # Headers go on the httpx client rather than the transport: in SDK 2.x
        # that is the only way through, and it is how an API key reaches a
        # hosted server (Composio wants `x-api-key`).
        async with create_mcp_http_client(headers=headers or None) as http_client:
            async with streamable_http_client(url, http_client=http_client) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    yield session
        return

    async with sse_client(url, headers=headers or None) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            yield session


def _root_cause(error: BaseException) -> BaseException:
    """The failure inside an exception group, which is the one worth reading.

    The MCP transports run on anyio task groups, so a plain 401 from a hosted
    server arrives wrapped as "unhandled errors in a TaskGroup (1
    sub-exception)" - true, and useless to someone looking at a Test button.
    """
    while isinstance(error, BaseExceptionGroup) and error.exceptions:
        error = error.exceptions[0]
    return error


async def discover_tools(server: McpServerConfig) -> list[McpToolSpec]:
    """Connect and list the server's tools."""
    try:
        async with _session(server) as session:
            result = await session.list_tools()
    except McpError:
        raise
    except Exception as error:  # noqa: BLE001 - any transport failure
        cause = _root_cause(error)
        logger.warning("MCP discovery failed for %s: %s", server.describe(), cause)
        raise McpError(f"Could not connect to '{server.slug}': {cause}") from error

    specs: list[McpToolSpec] = []

    for tool in result.tools:
        # SDK 2.x exposes `input_schema`; 1.x used the wire name `inputSchema`.
        # An empty schema here would leave the model unable to pass arguments,
        # so both are tried before falling back.
        schema = (
            getattr(tool, "input_schema", None)
            or getattr(tool, "inputSchema", None)
            or {"type": "object", "properties": {}}
        )

        annotations = getattr(tool, "annotations", None)

        specs.append(
            McpToolSpec(
                server_slug=server.slug,
                name=tool.name,
                description=tool.description or "",
                input_schema=schema,
                read_only_hint=_annotation(annotations, "read_only_hint", "readOnlyHint"),
                destructive_hint=_annotation(annotations, "destructive_hint", "destructiveHint"),
            )
        )

    return specs


def render_content(content: Any) -> Any:
    """Flatten an MCP result into something worth giving the model.

    Results are a list of typed content blocks. Text is what a model can act
    on; binary blocks are reduced to a note so a large image does not consume
    the context window as base64.
    """
    parts: list[str] = []

    for block in content or []:
        block_type = getattr(block, "type", None)

        if block_type == "text":
            parts.append(getattr(block, "text", ""))
        elif block_type == "resource":
            resource = getattr(block, "resource", None)
            text = getattr(resource, "text", None)
            parts.append(text if text else f"[resource: {getattr(resource, 'uri', 'unknown')}]")
        else:
            parts.append(f"[{block_type or 'unknown'} content omitted]")

    return "\n".join(part for part in parts if part)


async def call_tool(server: McpServerConfig, tool_name: str, arguments: dict) -> Any:
    """Invoke one tool on a server and return its rendered result."""
    try:
        async with _session(server) as session:
            result = await session.call_tool(tool_name, arguments)
    except McpError:
        raise
    except Exception as error:  # noqa: BLE001 - any transport failure
        cause = _root_cause(error)
        logger.warning("MCP call %s on %s failed: %r", tool_name, server.describe(), cause)
        raise McpError(f"Call to '{tool_name}' on '{server.slug}' failed: {cause}") from error

    rendered = render_content(getattr(result, "content", None))

    # MCP reports tool-level failure in-band, not as a transport error. The
    # loop needs it as a failed tool result so the model can recover. The
    # Python SDK names the field `is_error`; `isError` is the wire name and is
    # kept as a fallback for result objects that carry it as-is.
    if getattr(result, "is_error", False) or getattr(result, "isError", False):
        raise McpError(rendered or f"Tool '{tool_name}' reported an error.")

    return rendered
