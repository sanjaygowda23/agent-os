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
from typing import Any

from jsonschema import exceptions as schema_errors
from jsonschema import validators

from executor.runs import RunCancelled
from schemas import ToolDefinition
from tools.base import AgentTool, ToolContext, ToolError, ToolResult

logger = logging.getLogger(__name__)

# Set by the LLM provider when a model's tool-call arguments were not JSON.
MALFORMED_ARGUMENTS_KEY = "__malformed_arguments__"

# Enough for the model to fix its call without flooding the context.
MAX_REPORTED_SCHEMA_ERRORS = 3


MAX_SCHEMA_MESSAGE_CHARS = 300


def _describe(error: schema_errors.ValidationError) -> str:
    """A short message for one schema violation.

    jsonschema's own messages quote the offending value, which for a size
    limit means repeating the whole array or string back to the model.
    """
    limit, instance = error.validator_value, error.instance

    if error.validator == "maxItems" and isinstance(instance, list):
        return f"must have at most {limit} items (got {len(instance)})"
    if error.validator == "minItems" and isinstance(instance, list):
        return f"must have at least {limit} item{'s' if limit != 1 else ''} (got {len(instance)})"
    if error.validator == "maxLength" and isinstance(instance, str):
        return f"must be at most {limit} characters (got {len(instance)})"

    message = error.message
    if len(message) > MAX_SCHEMA_MESSAGE_CHARS:
        message = message[: MAX_SCHEMA_MESSAGE_CHARS - 3] + "..."
    return message


def _without_optional_nulls(schema: dict[str, Any], arguments: Any) -> Any:
    """Arguments as validated: a top-level null for an optional field is absent.

    Models often send `"limit": null` meaning "not given", and the tools
    already treat it that way. Rejecting it would cost a turn for nothing.
    Only the copy that is validated changes; the tool gets what was sent.
    """
    if not isinstance(arguments, dict):
        return arguments

    required = set(schema.get("required") or [])
    return {
        key: value
        for key, value in arguments.items()
        if value is not None or key in required
    }


def argument_errors(tool_name: str, schema: dict[str, Any], arguments: Any) -> str | None:
    """Check a call's arguments against the tool's input_schema.

    None means the arguments are acceptable. Otherwise the message is written
    for the model, which usually corrects its call on the next turn.

    A tool with no schema, or with a schema that is itself invalid (an MCP
    server can publish one), is not checked: refusing every call to a tool
    because its author made a mistake would be worse than letting it decide.
    """
    if isinstance(arguments, dict) and MALFORMED_ARGUMENTS_KEY in arguments:
        return (
            f"The arguments for '{tool_name}' were not valid JSON, so the tool was not "
            "run. Call it again with a JSON object that matches its parameters."
        )

    if not schema:
        return None

    try:
        validator_class = validators.validator_for(schema)
        validator_class.check_schema(schema)
    except schema_errors.SchemaError as error:
        logger.warning("Tool '%s' has an invalid input_schema; not checking it: %s", tool_name, error.message)
        return None

    errors = sorted(
        validator_class(schema).iter_errors(_without_optional_nulls(schema, arguments)),
        key=lambda error: list(error.absolute_path),
    )
    if not errors:
        return None

    problems = []
    for error in errors[:MAX_REPORTED_SCHEMA_ERRORS]:
        where = "/".join(str(part) for part in error.absolute_path)
        message = _describe(error)
        problems.append(f"{where}: {message}" if where else message)

    more = len(errors) - MAX_REPORTED_SCHEMA_ERRORS
    if more > 0:
        problems.append(f"... and {more} more")

    return (
        f"Invalid arguments for '{tool_name}', so the tool was not run: "
        + "; ".join(problems)
    )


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
        except RunCancelled:
            # The run was stopped while it waited. That ends the run; it is
            # not a failed approval for the model to work around.
            raise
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

        # --- Arguments must match the tool's input_schema -------------------
        #
        # Before approval, so nobody is asked to approve a call that cannot
        # run. Checked against the tool's own schema, not the run's copy: the
        # tool is what will receive these arguments.
        invalid = argument_errors(definition.name, tool.input_schema, arguments)
        if invalid is not None:
            logger.info("Refused tool '%s': %s", definition.name, invalid)
            return ToolResult(ok=False, error=invalid)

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
