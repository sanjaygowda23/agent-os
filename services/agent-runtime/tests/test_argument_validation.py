"""Tool arguments are checked against the tool's input_schema before it runs.

A call that does not match is refused with a message the model can act on,
and the tool itself is never invoked.
"""

from __future__ import annotations

from typing import Any

from schemas import ToolDefinition, ToolPermissions
from tools.base import AgentTool, ToolContext
from tools.registry import ToolRegistry, argument_errors


class RecordingTool(AgentTool):
    name = "lookup"
    description = "Look something up."
    input_schema = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "maxLength": 50},
            "limit": {"type": "integer", "minimum": 1, "maximum": 10},
        },
        "required": ["query"],
    }

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def execute(self, input: dict[str, Any], context: ToolContext) -> Any:
        self.calls.append(input)
        return "found"


def context(**overrides) -> ToolContext:
    return ToolContext(run_id="r", workspace_id="ws", agent_id="a", iteration=1, **overrides)


async def call(tool: AgentTool, arguments: dict, **definition: Any):
    registry = ToolRegistry([tool])
    return await registry.execute(
        definition=ToolDefinition(name=tool.name, **definition),
        arguments=arguments,
        context=context(),
    )


async def test_valid_arguments_run_the_tool():
    tool = RecordingTool()

    result = await call(tool, {"query": "pgvector", "limit": 3})

    assert result.ok is True
    assert tool.calls == [{"query": "pgvector", "limit": 3}]


async def test_a_missing_required_argument_is_refused_without_running():
    tool = RecordingTool()

    result = await call(tool, {"limit": 3})

    assert result.ok is False
    assert "'query' is a required property" in result.error
    assert tool.calls == []


async def test_a_wrong_type_names_the_field():
    tool = RecordingTool()

    result = await call(tool, {"query": "x", "limit": "3"})

    assert result.ok is False
    assert "limit:" in result.error
    assert tool.calls == []


async def test_extra_arguments_are_allowed_unless_the_schema_forbids_them():
    tool = RecordingTool()

    result = await call(tool, {"query": "x", "verbose": True})

    assert result.ok is True


async def test_null_for_an_optional_field_counts_as_not_given():
    # Models often send null for parameters they are not using.
    tool = RecordingTool()

    result = await call(tool, {"query": "x", "limit": None})

    assert result.ok is True
    assert tool.calls == [{"query": "x", "limit": None}]


async def test_null_for_a_required_field_is_still_refused():
    tool = RecordingTool()

    result = await call(tool, {"query": None})

    assert result.ok is False
    assert tool.calls == []


async def test_malformed_json_from_the_model_is_refused():
    tool = RecordingTool()

    result = await call(tool, {"__malformed_arguments__": "{oops"})

    assert result.ok is False
    assert "not valid JSON" in result.error
    assert tool.calls == []


async def test_an_invalid_call_never_reaches_the_approval_gate():
    tool = RecordingTool()
    asked: list[str] = []

    async def approve(name, arguments, tool_call_id):
        asked.append(name)
        raise AssertionError("should not be asked")

    registry = ToolRegistry([tool])
    result = await registry.execute(
        definition=ToolDefinition(
            name=tool.name, permissions=ToolPermissions(requires_approval=True)
        ),
        arguments={},
        context=context(request_approval=approve),
    )

    assert result.ok is False
    assert asked == []


def test_a_tool_without_a_schema_is_not_checked():
    assert argument_errors("anything", {}, {"whatever": 1}) is None


def test_an_invalid_schema_is_skipped_rather_than_blocking_the_tool():
    # An MCP server can publish a broken schema; the tool should still work.
    broken = {"type": "object", "properties": {"x": {"type": "not-a-type"}}}

    assert argument_errors("remote", broken, {"x": 1}) is None


def test_size_limits_are_reported_without_echoing_the_value():
    schema = {"type": "object", "properties": {"q": {"type": "string", "maxLength": 5}}}

    message = argument_errors("lookup", schema, {"q": "a" * 5000})

    assert message is not None
    assert "at most 5 characters (got 5000)" in message
    assert "aaaaaaaaaa" not in message


def test_only_the_first_few_problems_are_listed():
    schema = {
        "type": "object",
        "properties": {name: {"type": "integer"} for name in "abcdef"},
    }

    message = argument_errors("t", schema, {name: "x" for name in "abcdef"})

    assert message is not None
    assert "and 3 more" in message
