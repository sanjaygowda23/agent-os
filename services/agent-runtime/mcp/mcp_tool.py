"""MCP tools as `AgentTool`s (roadmap Section 4).

> Use one abstraction for native tools, MCP tools and future plugins.

That is the whole point of this module. An `McpTool` is an `AgentTool`, so it
goes through the same registry, the same Section 7 allow/deny and approval
checks, the same timeout and the same retry policy as `calculator` or
`file_read`. The loop cannot tell the difference, and neither can the policy
layer - which is exactly what Section 4 asks for.
"""

from __future__ import annotations

import re
from typing import Any

from mcp_client import McpError, McpServerConfig, McpToolSpec, call_tool
from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError

# MCP gives no machine-readable read/write signal, so a name-based heuristic
# decides the default. It is only a *default* - an operator sets the real
# policy per agent in `agent_tools`, and the registry enforces that.
#
# Matched as whole words of the tool name, not as substrings. Substrings got
# both directions wrong: `list_commits` contained "commit" and was called a
# write, and `add_issue_comment` - which posts to GitHub - matched nothing
# and was called a read, so it could run without approval.
_WRITE_VERBS = frozenset(
    {
        "add", "append", "approve", "archive", "assign", "cancel", "clear", "close",
        "comment", "commit", "create", "delete", "deploy", "drop", "edit", "execute",
        "fork", "grant", "insert", "invite", "kill", "label", "lock", "mark", "merge",
        "modify", "move", "patch", "post", "publish", "push", "put", "reject", "remove",
        "rename", "reopen", "replace", "reply", "reset", "restart", "revoke", "run",
        "send", "set", "star", "submit", "transfer", "trigger", "unassign", "unlock",
        "unstar", "update", "upload", "upsert", "write",
    }
)

_READ_VERBS = frozenset(
    {
        "browse", "check", "count", "describe", "download", "fetch", "find", "get",
        "inspect", "list", "lookup", "preview", "query", "read", "retrieve", "search",
        "show", "view",
    }
)


def _words(text: str) -> list[str]:
    """`createIssue`, `create_issue` and `GMAIL_SEND_EMAIL` all split into words."""
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", text)
    return [word for word in re.split(r"[^a-z0-9]+", spaced.lower()) if word]


def _stem(word: str) -> str:
    """Third-person verbs in descriptions: "deletes" -> "delete", "pushes" -> "push"."""
    if word.endswith("es") and word[:-2] in _WRITE_VERBS:
        return word[:-2]
    if word.endswith("s") and word[:-1] in _WRITE_VERBS:
        return word[:-1]
    return word


def infer_mode(
    tool_name: str,
    description: str,
    *,
    read_only_hint: bool | None = None,
    destructive_hint: bool | None = None,
) -> str:
    """Decide whether a tool writes (Section 7's read/write split).

    MCP's optional `ToolAnnotations` answer this directly, so they win when a
    server provides them. Most servers do not, hence the name heuristic.

    The heuristic is deliberately cautious: misclassifying a write tool as
    read-only is the dangerous direction, whereas a false "write" only means
    an operator has to opt in.
    """
    if destructive_hint is True:
        return "write"
    if read_only_hint is True:
        return "read"
    if read_only_hint is False:
        return "write"

    # The name decides when it names an action. A write verb anywhere wins
    # over a read verb (`get_or_create_x` writes); a name with only lookup
    # verbs is a read even if its description mentions writes it lists.
    name_words = set(_words(tool_name))
    if name_words & _WRITE_VERBS:
        return "write"
    if name_words & _READ_VERBS:
        return "read"

    # A name with no verb at all: fall back to what the description says.
    description_words = {_stem(word) for word in _words(description)}
    return "write" if description_words & _WRITE_VERBS else "read"


class McpTool(AgentTool):
    """One tool discovered on one MCP server."""

    def __init__(self, server: McpServerConfig, spec: McpToolSpec) -> None:
        self._server = server
        self._spec = spec

        self.name = spec.qualified_name
        # The server name is prepended so the model knows where the tool comes
        # from; the rest is the server's own description, which is untrusted
        # text reaching the prompt (see docs/security.md).
        self.description = (
            f"[{server.name}] {spec.description}"
            if spec.description
            else f"[{server.name}] {spec.name}"
        )
        self.input_schema = spec.input_schema
        self.default_permissions = ToolPermissions(
            mode=infer_mode(
                spec.name,
                spec.description,
                read_only_hint=spec.read_only_hint,
                destructive_hint=spec.destructive_hint,
            ),
            # Approval is an operator decision, and gating everything by
            # default would make every MCP tool unusable until Step 8.
            requires_approval=False,
        )
        self.default_timeout_ms = 60_000
        # An external server is more likely to be transiently unavailable than
        # a native tool, so one retry is the sensible default.
        self.default_retry_policy = self.default_retry_policy.model_copy(
            update={"max_attempts": 2, "backoff_ms": 1000}
        )

    @property
    def server_slug(self) -> str:
        return self._server.slug

    @property
    def remote_name(self) -> str:
        """The name on the server, without the mcp__<slug>__ prefix."""
        return self._spec.name

    async def execute(self, input: dict[str, Any], context: ToolContext) -> Any:
        try:
            return await call_tool(self._server, self._spec.name, input)
        except McpError as error:
            # A ToolError is reported to the model as a failed tool result
            # rather than ending the run - it may be able to recover.
            raise ToolError(str(error)) from error

    def descriptor(self) -> dict[str, Any]:
        entry = super().descriptor()
        entry["source"] = "mcp"
        entry["serverSlug"] = self._server.slug
        entry["serverName"] = self._server.name
        return entry
