"""Registry policy enforcement (roadmap Section 4 and Section 7).

Covers the checks that run before any tool executes: tool-level allow/deny,
read vs. write separation, and approval gating.
"""

from __future__ import annotations

import pytest

from executor.approvals import ApprovalDecision
from schemas import RetryPolicy, ToolDefinition, ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError
from tools.registry import ToolRegistry, build_default_registry


class ReadTool(AgentTool):
    name = "reader"
    description = "Reads."
    input_schema = {"type": "object", "properties": {}}
    default_permissions = ToolPermissions(mode="read")

    async def execute(self, input: dict, context: ToolContext) -> str:
        return "read ok"


class WriteTool(AgentTool):
    name = "writer"
    description = "Writes."
    input_schema = {"type": "object", "properties": {}}
    default_permissions = ToolPermissions(mode="write")

    async def execute(self, input: dict, context: ToolContext) -> str:
        return "write ok"


class ExpectedFailureTool(AgentTool):
    name = "picky"
    input_schema = {"type": "object", "properties": {}}

    def __init__(self) -> None:
        self.calls = 0

    async def execute(self, input: dict, context: ToolContext) -> str:
        self.calls += 1
        raise ToolError("bad input")


def definition(name: str, **overrides) -> ToolDefinition:
    return ToolDefinition(name=name, **overrides)


def context(**overrides) -> ToolContext:
    return ToolContext(run_id="r", workspace_id="ws", agent_id="a", iteration=1, **overrides)


# ---------------------------------------------------------------------------
# Allow / deny
# ---------------------------------------------------------------------------


def test_only_registered_tools_are_advertised():
    registry = ToolRegistry([ReadTool()])

    available = registry.definitions_for([definition("reader"), definition("ghost")])

    assert [tool.name for tool in available] == ["reader"]


async def test_an_unregistered_tool_is_refused_if_called_anyway():
    registry = ToolRegistry([ReadTool()])

    result = await registry.execute(
        definition=definition("ghost"), arguments={}, context=context()
    )

    assert result.ok is False
    assert "Unknown tool" in result.error


# ---------------------------------------------------------------------------
# Section 7: read vs. destructive/write
# ---------------------------------------------------------------------------


async def test_a_write_tool_cannot_be_disguised_as_read_only():
    registry = ToolRegistry([WriteTool()])

    result = await registry.execute(
        definition=definition("writer", permissions=ToolPermissions(mode="read")),
        arguments={},
        context=context(),
    )

    assert result.ok is False
    assert "read-only" in result.error


async def test_a_write_tool_runs_when_configured_as_write():
    registry = ToolRegistry([WriteTool()])

    result = await registry.execute(
        definition=definition("writer", permissions=ToolPermissions(mode="write")),
        arguments={},
        context=context(),
    )

    assert result.ok is True
    assert result.result == "write ok"


# ---------------------------------------------------------------------------
# Section 7: approval gating (until Step 8 provides the flow)
# ---------------------------------------------------------------------------


def test_approval_gated_tools_are_still_offered():
    """The gate fires at call time; hiding the tool would defeat the point."""
    registry = ToolRegistry([WriteTool()])

    available = registry.definitions_for(
        [definition("writer", permissions=ToolPermissions(mode="write", requires_approval=True))]
    )

    assert [tool.name for tool in available] == ["writer"]


async def test_execution_waits_for_approval_before_running_the_tool():
    tool = WriteTool()
    registry = ToolRegistry([tool])
    asked: list[tuple[str, str]] = []

    async def approve(tool_name, arguments, tool_call_id):
        asked.append((tool_name, tool_call_id))
        return ApprovalDecision(approved=True, status="approved")

    result = await registry.execute(
        definition=definition(
            "writer", permissions=ToolPermissions(mode="write", requires_approval=True)
        ),
        arguments={},
        context=context(request_approval=approve, tool_call_id="call-1"),
    )

    assert asked == [("writer", "call-1")]
    assert result.ok is True
    assert result.result == "write ok"


async def test_a_denied_call_does_not_run_the_tool():
    class Spy(AgentTool):
        name = "writer"
        input_schema = {"type": "object", "properties": {}}
        default_permissions = ToolPermissions(mode="write")

        def __init__(self) -> None:
            self.ran = False

        async def execute(self, input: dict, context: ToolContext) -> str:
            self.ran = True
            return "should not happen"

    spy = Spy()

    async def deny(tool_name, arguments, tool_call_id):
        return ApprovalDecision(approved=False, status="denied", reason="not this time")

    result = await ToolRegistry([spy]).execute(
        definition=definition(
            "writer", permissions=ToolPermissions(mode="write", requires_approval=True)
        ),
        arguments={},
        context=context(request_approval=deny),
    )

    assert spy.ran is False
    assert result.ok is False
    assert "Denied by a human reviewer" in result.error
    assert "not this time" in result.error


async def test_an_expired_approval_reads_as_a_timeout():
    async def expire(tool_name, arguments, tool_call_id):
        return ApprovalDecision(approved=False, status="expired")

    result = await ToolRegistry([WriteTool()]).execute(
        definition=definition(
            "writer", permissions=ToolPermissions(mode="write", requires_approval=True)
        ),
        arguments={},
        context=context(request_approval=expire),
    )

    assert result.ok is False
    assert "in time" in result.error


async def test_with_no_approver_the_call_is_refused_not_allowed():
    """Section 7 says these need approval, so no approver means no."""
    result = await ToolRegistry([WriteTool()]).execute(
        definition=definition(
            "writer", permissions=ToolPermissions(mode="write", requires_approval=True)
        ),
        arguments={},
        context=context(),
    )

    assert result.ok is False
    assert "not available" in result.error


async def test_a_failing_approval_service_does_not_run_the_tool():
    async def broken(tool_name, arguments, tool_call_id):
        raise RuntimeError("control plane down")

    result = await ToolRegistry([WriteTool()]).execute(
        definition=definition(
            "writer", permissions=ToolPermissions(mode="write", requires_approval=True)
        ),
        arguments={},
        context=context(request_approval=broken),
    )

    assert result.ok is False
    assert "Could not request approval" in result.error


# ---------------------------------------------------------------------------
# Section 4: retry semantics
# ---------------------------------------------------------------------------


async def test_expected_failures_are_not_retried():
    """A ToolError means bad input; retrying it just burns the budget."""
    tool = ExpectedFailureTool()
    registry = ToolRegistry([tool])

    result = await registry.execute(
        definition=definition("picky", retry_policy=RetryPolicy(max_attempts=3, backoff_ms=0)),
        arguments={},
        context=context(),
    )

    assert result.ok is False
    assert result.error == "bad input"
    assert tool.calls == 1


# ---------------------------------------------------------------------------
# The shipped registry (Section 3, Phase 2)
# ---------------------------------------------------------------------------


def test_default_registry_carries_every_shipped_tool():
    """Phase 2 tools, plus the Phase 4 knowledge and memory tools."""
    names = build_default_registry().names()

    assert set(names) == {
        # Section 3, Phase 2
        "web_search",
        "url_fetch",
        "file_read",
        "file_write",
        "file_list",
        "file_search",
        "calculator",
        "data_process",
        "code_execute",
        # Section 3, Phase 4
        "knowledge_search",
        "memory_save",
        # Section 3, Phase 5
        "browser_open",
        "browser_click",
        "browser_type",
        "browser_extract",
        "browser_screenshot",
        # Section 3, Phase 7
        "create_artifact",
        # Stock market data
        "get_stock_quote",
        "get_historical_prices",
        "get_technical_indicators",
        "get_company_fundamentals",
        "compare_stocks",
    }


def test_no_delete_tool_exists():
    """Phase 2 lists read/write/list/search. Deletion needs Step 8 approvals."""
    names = build_default_registry().names()

    assert not any("delete" in name or "remove" in name for name in names)


def test_descriptors_expose_the_section_4_fields():
    descriptors = {entry["name"]: entry for entry in build_default_registry().descriptors()}
    calculator = descriptors["calculator"]

    assert calculator["description"]
    assert calculator["inputSchema"]["type"] == "object"
    assert calculator["defaultPermissions"]["mode"] == "read"
    assert calculator["defaultTimeoutMs"] > 0
    assert calculator["defaultRetryPolicy"]["maxAttempts"] >= 1


@pytest.mark.parametrize(
    ("tool", "mode"),
    [
        ("web_search", "read"),
        ("url_fetch", "read"),
        ("file_read", "read"),
        ("file_list", "read"),
        ("file_search", "read"),
        ("calculator", "read"),
        ("data_process", "read"),
        ("knowledge_search", "read"),
        ("browser_open", "read"),
        ("browser_extract", "read"),
        ("browser_screenshot", "read"),
        ("file_write", "write"),
        ("browser_click", "write"),
        ("browser_type", "write"),
        ("code_execute", "write"),
        ("memory_save", "write"),
        ("create_artifact", "write"),
    ],
)
def test_every_tool_declares_its_section_7_mode(tool, mode):
    descriptors = {entry["name"]: entry for entry in build_default_registry().descriptors()}
    assert descriptors[tool]["defaultPermissions"]["mode"] == mode
