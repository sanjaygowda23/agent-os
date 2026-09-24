"""The single tool abstraction (roadmap Section 4).

> Use one abstraction for native tools, MCP tools and future plugins. Each tool
> should expose a name, description, JSON Schema, executor, permissions,
> timeout and retry policy.

`AgentTool` is that abstraction on the Python side; `packages/tool-sdk` is its
TypeScript counterpart. Native tools are registered here in Step 3, MCP tools
in Step 5, and both use this interface rather than growing a second one.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from schemas import RetryPolicy, ToolPermissions


class ToolError(Exception):
    """A tool failed in a way worth reporting to the model verbatim.

    Distinct from an unexpected exception: the message is written for the
    model to read and act on, so it must not leak host paths or internals.
    """


@dataclass
class ToolContext:
    """What a tool is allowed to know about the run invoking it.

    Deliberately narrow: no database handle, no host filesystem root, no
    credentials. Section 7 - "Never expose unrestricted host access to an
    agent." File tools derive their sandbox from `workspace_id` via
    tools/sandbox.py rather than being handed a path.
    """

    run_id: str
    workspace_id: str
    agent_id: str
    iteration: int
    #: The top-level run. Differs from `run_id` inside a delegated sub-agent,
    #: whose own id is composite and is not a row in `runs`.
    root_run_id: str = ""

    @property
    def storage_run_id(self) -> str:
        """The run id to persist against."""
        return self.root_run_id or self.run_id

    # --- optional sinks, supplied by the loop -----------------------------
    #
    # A tool that merely computes something needs neither. They exist for the
    # delegation tool (Section 6), whose work is significant enough that
    # hiding it inside a tool result would break two things: the Section 12
    # timeline would not show sub-agent activity, and sub-agent tokens would
    # escape the Phase 1 cost tracking entirely.

    #: Emit an extra event onto the run's timeline.
    emit: Callable[[str, dict[str, Any]], Awaitable[None]] | None = None
    #: Add tokens and cost to the parent run's running total.
    add_usage: Callable[[int, int, float], None] | None = None
    #: How deeply nested this run is; 0 is top level.
    depth: int = 0
    #: The model's id for the call in flight, so an approval decision binds to
    #: exactly this invocation and cannot be replayed against another.
    tool_call_id: str | None = None
    #: Pause for a human decision (Section 7). Set by the loop when a control
    #: plane is reachable; None means approvals cannot be obtained.
    request_approval: Callable[[str, dict[str, Any], str], Awaitable[Any]] | None = None

    async def emit_event(self, type_: str, data: dict[str, Any]) -> None:
        """Emit if the loop provided a sink, otherwise do nothing."""
        if self.emit is not None:
            await self.emit(type_, data)

    def report_usage(self, prompt_tokens: int, completion_tokens: int, cost: float) -> None:
        if self.add_usage is not None:
            self.add_usage(prompt_tokens, completion_tokens, cost)


@dataclass
class ToolResult:
    ok: bool
    result: Any = None
    error: str | None = None


class AgentTool(ABC):
    """Section 4's interface, one to one.

    `default_permissions` is the tool author's declaration of what the tool
    does - Section 7's "separate read operations from destructive/write
    operations". An operator can tighten it per agent via `agent_tools`, but
    the default is what a tool is assigned with.
    """

    name: str
    description: str = ""
    input_schema: dict[str, Any] = {}
    default_permissions: ToolPermissions = ToolPermissions()
    default_timeout_ms: int = 30_000
    default_retry_policy: RetryPolicy = RetryPolicy()

    @abstractmethod
    async def execute(self, input: dict[str, Any], context: ToolContext) -> Any:
        """Run the tool.

        Raise `ToolError` for an expected failure; any other exception is
        caught by the registry and reported generically.
        """

    def descriptor(self) -> dict[str, Any]:
        """The tool as the API advertises it to the UI (Section 12)."""
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema,
            "defaultPermissions": {
                "mode": self.default_permissions.mode,
                "requiresApproval": self.default_permissions.requires_approval,
            },
            "defaultTimeoutMs": self.default_timeout_ms,
            "defaultRetryPolicy": {
                "maxAttempts": self.default_retry_policy.max_attempts,
                "backoffMs": self.default_retry_policy.backoff_ms,
            },
        }
