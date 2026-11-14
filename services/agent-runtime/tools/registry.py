"""Tool registry - the "Tool Registry" box in the Section 2 architecture.

Holds the Section 4 policy every tool gets uniformly (timeout, retry) and the
Section 7 policy checks that run before any tool executes:

- **tool-level allow/deny** - only tools assigned to the agent and enabled in
  `agent_tools` reach the registry at all; anything else is not advertised to
  the model and is refused if it asks anyway.
- **read vs. destructive/write** - a tool declares its mode; an operator can
  tighten it per agent but not loosen it below what the tool declares.
- **approval gating** - a call needing approval pauses here while a person
  decides (Section 3 Phase 7). The wait happens *before* the tool runs, so a
  tool can never act and then ask.
"""

from __future__ import annotations

import asyncio
import logging

from schemas import ToolDefinition
from tools.base import AgentTool, ToolContext, ToolError, ToolResult

logger = logging.getLogger(__name__)


class ToolRegistry:
    def __init__(self, tools: list[AgentTool] | None = None) -> None:
        self._tools: dict[str, AgentTool] = {}
        for tool in tools or []:
            self.register(tool)

    def register(self, tool: AgentTool) -> None:
        if tool.name in self._tools:
            raise ValueError(f"Tool '{tool.name}' is already registered.")
        self._tools[tool.name] = tool

    def with_tools(self, extra: list[AgentTool]) -> "ToolRegistry":
        """A new registry: this one's tools, plus `extra`.

        MCP servers are configured per workspace while the native registry is
        process-global, so a run's tool set is composed rather than mutated -
        one workspace's MCP tools must never leak into another's run.

        A discovered tool whose name collides with a native one is dropped.
        MCP names are already namespaced as mcp__<slug>__<tool>, so a collision
        means something is wrong, and silently shadowing `file_read` with a
        remote tool of the same name would be a Section 7 problem.
        """
        combined = ToolRegistry(list(self._tools.values()))

        for tool in extra:
            if tool.name in combined._tools:
                logger.warning("Ignoring tool '%s': that name is already taken", tool.name)
                continue
            combined.register(tool)

        return combined

    def get(self, name: str) -> AgentTool | None:
        return self._tools.get(name)

    def names(self) -> list[str]:
        return sorted(self._tools)

    def descriptors(self) -> list[dict]:
        """Every registered tool, for the API's tool catalogue."""
        return [self._tools[name].descriptor() for name in self.names()]

    def definitions_for(self, requested: list[ToolDefinition]) -> list[ToolDefinition]:
        """Narrow a run's requested tools to those this build can execute.

        Approval-gated tools *are* offered now: the gate is enforced when the
        call happens, not by hiding the tool. Withholding it would leave the
        model unable to do what an operator explicitly permitted under review.
        """
        available: list[ToolDefinition] = []

        for definition in requested:
            if self.get(definition.name) is None:
                logger.warning("Agent requested unregistered tool '%s'", definition.name)
                continue

            available.append(definition)

        return available

    def _policy_error(self, tool: AgentTool, definition: ToolDefinition) -> str | None:
        """Section 7 checks that run before execution. None means allowed."""
        # An operator may restrict a write tool no further than the tool's own
        # declaration; they may not declare a write tool read-only and thereby
        # sneak it past a read-only policy.
        if tool.default_permissions.mode == "write" and definition.permissions.mode == "read":
            return (
                f"Tool '{definition.name}' performs writes but is configured as "
                "read-only. Update its permissions to use it."
            )

        return None

    async def _await_approval(
        self,
        definition: ToolDefinition,
        arguments: dict,
        context: ToolContext,
    ) -> ToolResult | None:
        """Pause for a human decision. None means approved."""
        if context.request_approval is None:
            # No gate wired in (a unit test, or a runtime built without the
            # control plane). Refusing is the only safe default: Section 7
            # says these actions need approval, so no approver means no.
            logger.warning(
                "Tool '%s' needs approval but no approval gate is available",
                definition.name,
            )
            return ToolResult(
                ok=False,
                error=(
                    f"Tool '{definition.name}' requires human approval, which is not "
                    "available on this runtime."
                ),
            )

        try:
            decision = await context.request_approval(
                definition.name, arguments, context.tool_call_id or ""
            )
        except Exception as error:  # noqa: BLE001 - control plane unreachable
            logger.exception("Approval request failed for '%s'", definition.name)
            return ToolResult(
                ok=False,
                error=f"Could not request approval for '{definition.name}': {error}",
            )

        if decision.approved:
            return None

        return ToolResult(ok=False, error=decision.denial_message)

    async def execute(
        self,
        *,
        definition: ToolDefinition,
        arguments: dict,
        context: ToolContext,
    ) -> ToolResult:
        """Execute one tool call under its Section 4 timeout and retry policy.

        Never raises: a failure is returned as a ToolResult so the loop can
        feed it back to the model, which is usually more useful than aborting
        the whole run.
        """
        tool = self.get(definition.name)
        if tool is None:
            return ToolResult(ok=False, error=f"Unknown tool: {definition.name}")

        denial = self._policy_error(tool, definition)
        if denial is not None:
            logger.info("Refused tool '%s': %s", definition.name, denial)
            return ToolResult(ok=False, error=denial)

        # --- Section 7: require approval for sensitive actions -------------
        #
        # Before the tool runs, never after. A denial is returned as a failed
        # result so the model can choose something else, rather than ending
        # the run.
        if definition.permissions.requires_approval:
            refusal = await self._await_approval(definition, arguments, context)
            if refusal is not None:
                return refusal

        timeout_s = definition.timeout_ms / 1000
        attempts = definition.retry_policy.max_attempts
        backoff_s = definition.retry_policy.backoff_ms / 1000

        last_error = "Tool did not run."

        for attempt in range(1, attempts + 1):
            try:
                result = await asyncio.wait_for(
                    tool.execute(arguments, context), timeout=timeout_s
                )
                return ToolResult(ok=True, result=result)

            except asyncio.TimeoutError:
                last_error = f"Tool '{definition.name}' timed out after {definition.timeout_ms}ms."

            except asyncio.CancelledError:
                # Run cancellation must propagate, never be retried.
                raise

            except ToolError as error:
                # An expected failure, written for the model. Not retried:
                # bad input will fail the same way next time.
                return ToolResult(ok=False, error=str(error))

            except Exception as error:  # noqa: BLE001 - surfaced to the model
                last_error = f"Tool '{definition.name}' failed: {error}"
                logger.exception("Tool '%s' raised on attempt %d", definition.name, attempt)

            if attempt < attempts:
                await asyncio.sleep(backoff_s * attempt)

        return ToolResult(ok=False, error=last_error)


def build_default_registry() -> ToolRegistry:
    """The registry the service runs with (roadmap Section 3, Phase 2)."""
    # Imported here so a missing optional dependency cannot break module import.
    from tools.artifacts import build_artifact_tools
    from tools.browser import build_browser_tools
    from tools.calculator import CalculatorTool
    from tools.code_exec import CodeExecutionTool
    from tools.data import DataProcessingTool
    from tools.files import FileListTool, FileReadTool, FileSearchTool, FileWriteTool
    from tools.knowledge import KnowledgeSearchTool, MemorySaveTool
    from tools.market_data import build_market_data_tools
    from tools.url_fetch import UrlFetchTool
    from tools.web_search import WebSearchTool

    return ToolRegistry(
        [
            WebSearchTool(),
            UrlFetchTool(),
            FileReadTool(),
            FileWriteTool(),
            FileListTool(),
            FileSearchTool(),
            CalculatorTool(),
            DataProcessingTool(),
            CodeExecutionTool(),
            KnowledgeSearchTool(),
            MemorySaveTool(),
            # Section 3 Phase 5.
            *build_browser_tools(),
            # Section 3 Phase 7.
            *build_artifact_tools(),
            # Stock market data: quotes, history, indicators, fundamentals.
            *build_market_data_tools(),
        ]
    )
