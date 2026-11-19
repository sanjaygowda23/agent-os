"""Tests for the Section 5 agent loop.

The loop is the core engineering piece of the project, so these cover its
actual behaviour: streaming, the tool round-trip, cancellation, iteration
bounds, and cost accounting - with a fake provider, so no network is involved.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

import pytest

from executor.loop import execute_run
from executor.runs import RunHandle
from llm_provider import CompletionResult, ContentDelta, LLMError, LLMProvider, LLMStreamItem
from schemas import (
    AgentConfig,
    Message,
    RunRequest,
    ToolCall,
    ToolDefinition,
    ToolPermissions,
)
from tools.base import AgentTool, ToolContext
from tools.registry import ToolRegistry


class ScriptedProvider(LLMProvider):
    """Replays a prepared list of turns, one per loop iteration."""

    def __init__(self, turns: list[CompletionResult], deltas: bool = True) -> None:
        self._turns = turns
        self._deltas = deltas
        self.calls: list[list[Message]] = []

    async def stream_chat(
        self,
        *,
        agent: AgentConfig,
        messages: list[Message],
        tools: list[ToolDefinition],
    ) -> AsyncIterator[LLMStreamItem]:
        # Snapshot what the loop actually sent, for assertions.
        self.calls.append([m.model_copy(deep=True) for m in messages])
        self.tools_sent = getattr(self, "tools_sent", []) + [[t.name for t in tools]]

        if not self._turns:
            raise LLMError("ScriptedProvider ran out of turns.")

        turn = self._turns.pop(0)

        if self._deltas and turn.content:
            for word in turn.content.split(" "):
                yield ContentDelta(text=word + " ")

        yield turn


class EchoTool(AgentTool):
    name = "echo"
    description = "Echo the input back."
    input_schema = {"type": "object", "properties": {"value": {"type": "string"}}}
    permissions = ToolPermissions(mode="read")

    def __init__(self) -> None:
        self.calls: list[dict] = []

    async def execute(self, input: dict, context: ToolContext) -> dict:
        self.calls.append(input)
        return {"echoed": input.get("value")}


class ExplodingTool(AgentTool):
    name = "explode"
    description = "Always fails."
    input_schema = {"type": "object", "properties": {}}

    async def execute(self, input: dict, context: ToolContext) -> dict:
        raise RuntimeError("boom")


class SlowTool(AgentTool):
    name = "slow"
    description = "Sleeps past its timeout."
    input_schema = {"type": "object", "properties": {}}

    async def execute(self, input: dict, context: ToolContext) -> dict:
        await asyncio.sleep(5)
        return {}


def make_request(**overrides) -> RunRequest:
    defaults = dict(
        run_id="run-1",
        workspace_id="ws-1",
        agent=AgentConfig(
            id="agent-1",
            name="Tester",
            system_prompt="You are a test agent.",
            model="openai/gpt-4o-mini",
            max_iterations=5,
        ),
        history=[],
        message="Hello",
        tools=[],
    )
    defaults.update(overrides)
    return RunRequest(**defaults)


def tool_definition(name: str, **overrides) -> ToolDefinition:
    return ToolDefinition(name=name, description=name, input_schema={}, **overrides)


async def collect(request: RunRequest, provider: LLMProvider, registry: ToolRegistry):
    handle = RunHandle(request.run_id)
    return [event async for event in execute_run(
        request, provider=provider, registry=registry, handle=handle
    )]


# ---------------------------------------------------------------------------
# The plain path: no tools, one LLM call, final response
# ---------------------------------------------------------------------------


async def test_completes_without_tool_calls():
    provider = ScriptedProvider([CompletionResult(content="Hi there", prompt_tokens=10, completion_tokens=4)])
    events = await collect(make_request(), provider, ToolRegistry())
    types = [event.type for event in events]

    assert types[0] == "run_started"
    assert types[-1] == "run_completed"
    assert "tool_call" not in types
    assert events[-1].data["output"] == "Hi there"
    assert events[-1].data["iterations"] == 1


async def test_streams_content_deltas():
    provider = ScriptedProvider([CompletionResult(content="one two three")])
    events = await collect(make_request(), provider, ToolRegistry())

    deltas = [event.data["delta"] for event in events if event.type == "message_delta"]
    assert "".join(deltas).strip() == "one two three"


async def test_sequence_numbers_are_monotonic():
    provider = ScriptedProvider([CompletionResult(content="hello world")])
    events = await collect(make_request(), provider, ToolRegistry())

    assert [event.seq for event in events] == list(range(len(events)))


async def test_system_prompt_leads_the_context():
    provider = ScriptedProvider([CompletionResult(content="ok")])
    await collect(make_request(), provider, ToolRegistry())

    first_call = provider.calls[0]
    assert first_call[0].role == "system"
    assert "You are a test agent." in first_call[0].content
    assert first_call[-1].role == "user"
    assert first_call[-1].content == "Hello"


# ---------------------------------------------------------------------------
# The tool round-trip - the part Section 5 is actually about
# ---------------------------------------------------------------------------


async def test_executes_tool_then_calls_the_model_again():
    tool = EchoTool()
    registry = ToolRegistry([tool])

    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[ToolCall(id="call-1", name="echo", arguments={"value": "ping"})],
            ),
            CompletionResult(content="It said ping."),
        ]
    )

    request = make_request(tools=[tool_definition("echo")])
    events = await collect(request, provider, registry)
    types = [event.type for event in events]

    assert "tool_call" in types
    assert "tool_result" in types
    assert types[-1] == "run_completed"
    assert tool.calls == [{"value": "ping"}]

    # Two model calls: the first asked for the tool, the second saw its result.
    assert len(provider.calls) == 2

    second_call = provider.calls[1]
    assert second_call[-2].role == "assistant"
    assert second_call[-2].tool_calls[0].name == "echo"
    assert second_call[-1].role == "tool"
    assert second_call[-1].tool_call_id == "call-1"
    assert "ping" in second_call[-1].content


async def test_identical_calls_in_one_turn_run_once():
    tool = EchoTool()
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[
                    ToolCall(id="call-1", name="echo", arguments={"value": "ping"}),
                    ToolCall(id="call-2", name="echo", arguments={"value": "ping"}),
                    ToolCall(id="call-3", name="echo", arguments={"value": "pong"}),
                ],
            ),
            CompletionResult(content="done"),
        ]
    )

    events = await collect(
        make_request(tools=[tool_definition("echo")]), provider, ToolRegistry([tool])
    )

    assert tool.calls == [{"value": "ping"}, {"value": "pong"}]
    assert [e.data["toolCallId"] for e in events if e.type == "tool_call"] == ["call-1", "call-3"]

    # The turn sent back carries only the calls that ran, each answered -
    # a provider rejects a tool call that has no result.
    assistant = next(m for m in provider.calls[1] if m.role == "assistant")
    assert [c.id for c in assistant.tool_calls] == ["call-1", "call-3"]
    assert [m.tool_call_id for m in provider.calls[1] if m.role == "tool"] == ["call-1", "call-3"]

    completed = next(e for e in events if e.type == "message_completed")
    assert completed.data["droppedToolCalls"] == 1


async def test_a_runaway_turn_is_capped():
    """gpt-4o-mini once returned 376 tool calls in one turn; OpenAI rejects
    a message carrying more than 128, so the overflow must not be sent back."""
    from executor.loop import MAX_TOOL_CALLS_PER_TURN

    tool = EchoTool()
    calls = [
        ToolCall(id=f"call-{i}", name="echo", arguments={"value": str(i)})
        for i in range(200)
    ]
    provider = ScriptedProvider(
        [CompletionResult(content="", tool_calls=calls), CompletionResult(content="done")]
    )

    events = await collect(
        make_request(tools=[tool_definition("echo")]), provider, ToolRegistry([tool])
    )

    assert len(tool.calls) == MAX_TOOL_CALLS_PER_TURN
    assert sum(1 for e in events if e.type == "tool_call") == MAX_TOOL_CALLS_PER_TURN
    assert events[-1].type == "run_completed"

    assistant = next(m for m in provider.calls[1] if m.role == "assistant")
    assert len(assistant.tool_calls) == MAX_TOOL_CALLS_PER_TURN
    assert sum(1 for m in provider.calls[1] if m.role == "tool") == MAX_TOOL_CALLS_PER_TURN


async def test_tool_failure_is_fed_back_not_fatal():
    registry = ToolRegistry([ExplodingTool()])
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[ToolCall(id="call-1", name="explode", arguments={})],
            ),
            CompletionResult(content="That tool failed, here is another answer."),
        ]
    )

    request = make_request(tools=[tool_definition("explode")])
    events = await collect(request, provider, registry)

    result = next(event for event in events if event.type == "tool_result")
    assert result.data["ok"] is False
    assert "boom" in result.data["error"]

    # The run still completes - recovering is the model's job.
    assert events[-1].type == "run_completed"
    assert provider.calls[1][-1].content.startswith("Error:")


async def test_tool_timeout_is_reported_as_a_failed_result():
    registry = ToolRegistry([SlowTool()])
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[ToolCall(id="call-1", name="slow", arguments={})],
            ),
            CompletionResult(content="Gave up on that."),
        ]
    )

    request = make_request(tools=[tool_definition("slow", timeout_ms=1000)])
    events = await collect(request, provider, registry)

    result = next(event for event in events if event.type == "tool_result")
    assert result.data["ok"] is False
    assert "timed out" in result.data["error"]


async def test_retry_policy_is_honoured():
    attempts = {"count": 0}

    class FlakyTool(AgentTool):
        name = "flaky"
        input_schema = {"type": "object", "properties": {}}

        async def execute(self, input: dict, context: ToolContext) -> str:
            attempts["count"] += 1
            if attempts["count"] < 3:
                raise RuntimeError("not yet")
            return "third time"

    registry = ToolRegistry([FlakyTool()])
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[ToolCall(id="call-1", name="flaky", arguments={})],
            ),
            CompletionResult(content="done"),
        ]
    )

    request = make_request(
        tools=[tool_definition("flaky", retry_policy={"max_attempts": 3, "backoff_ms": 0})]
    )
    events = await collect(request, provider, registry)

    assert attempts["count"] == 3
    result = next(event for event in events if event.type == "tool_result")
    assert result.data["ok"] is True


async def test_unregistered_tools_are_not_advertised():
    registry = ToolRegistry()  # empty, as in Step 2
    provider = ScriptedProvider([CompletionResult(content="No tools for me.")])

    request = make_request(tools=[tool_definition("web_search")])
    await collect(request, provider, registry)

    # build_context tells the model it has none, rather than offering a tool
    # the runtime cannot execute.
    assert "no tools available" in provider.calls[0][0].content.lower()


async def test_hallucinated_tool_is_reported_to_the_model():
    registry = ToolRegistry([EchoTool()])
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[ToolCall(id="call-1", name="not_a_tool", arguments={})],
            ),
            CompletionResult(content="Sorry about that."),
        ]
    )

    request = make_request(tools=[tool_definition("echo")])
    events = await collect(request, provider, registry)

    result = next(event for event in events if event.type == "tool_result")
    assert result.data["ok"] is False
    assert "Unknown tool" in result.data["error"]
    assert events[-1].type == "run_completed"


# ---------------------------------------------------------------------------
# Bounds, cancellation, failure
# ---------------------------------------------------------------------------


async def test_stops_at_max_iterations():
    tool = EchoTool()
    registry = ToolRegistry([tool])

    # Always calls a tool, never answers.
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[ToolCall(id=f"call-{i}", name="echo", arguments={"value": str(i)})],
            )
            for i in range(10)
        ]
    )

    request = make_request(
        agent=AgentConfig(id="a", name="A", model="openai/gpt-4o-mini", max_iterations=3),
        tools=[tool_definition("echo")],
    )
    events = await collect(request, provider, registry)

    assert events[-1].type == "run_failed"
    assert events[-1].data["iterations"] == 3
    assert len(tool.calls) == 3


async def test_the_last_iteration_withholds_tools_so_the_model_answers():
    """A model that keeps calling tools still gets to write an answer."""
    tool = EchoTool()
    provider = ScriptedProvider(
        [
            CompletionResult(content="", tool_calls=[ToolCall(id="c1", name="echo", arguments={"value": "1"})]),
            CompletionResult(content="", tool_calls=[ToolCall(id="c2", name="echo", arguments={"value": "2"})]),
            CompletionResult(content="Partial answer: the data source was down."),
        ]
    )
    request = make_request(
        agent=AgentConfig(id="a", name="A", model="openai/gpt-4o-mini", max_iterations=3),
        tools=[tool_definition("echo")],
    )
    events = await collect(request, provider, ToolRegistry([tool]))

    assert events[-1].type == "run_completed"
    assert events[-1].data["output"].startswith("Partial answer")
    assert provider.tools_sent == [["echo"], ["echo"], []]
    final_messages = provider.calls[-1]
    assert final_messages[-1].role == "system"
    assert "final step" in final_messages[-1].content


async def test_a_single_iteration_agent_keeps_its_tools():
    provider = ScriptedProvider([CompletionResult(content="done")])
    request = make_request(
        agent=AgentConfig(id="a", name="A", model="openai/gpt-4o-mini", max_iterations=1),
        tools=[tool_definition("echo")],
    )
    await collect(request, provider, ToolRegistry([EchoTool()]))

    # A one-iteration agent keeps its tools: its only turn is not a "final" one.
    assert provider.tools_sent == [["echo"]]


async def test_cancellation_emits_run_cancelled():
    provider = ScriptedProvider([CompletionResult(content="a b c d e f")])
    request = make_request()
    handle = RunHandle(request.run_id)

    events = []
    async for event in execute_run(
        request, provider=provider, registry=ToolRegistry(), handle=handle
    ):
        events.append(event)
        # Cancel as soon as the model starts streaming.
        if event.type == "message_delta":
            handle.cancel()

    assert events[-1].type == "run_cancelled"
    assert not any(event.type == "run_completed" for event in events)


async def test_provider_error_becomes_run_failed():
    class BrokenProvider(LLMProvider):
        async def stream_chat(self, *, agent, messages, tools):
            raise LLMError("gateway exploded")
            yield  # pragma: no cover - makes this an async generator

    events = await collect(make_request(), BrokenProvider(), ToolRegistry())

    assert events[-1].type == "run_failed"
    assert "gateway exploded" in events[-1].data["error"]


# ---------------------------------------------------------------------------
# Token and estimated cost tracking (Phase 1)
# ---------------------------------------------------------------------------


async def test_usage_accumulates_across_iterations():
    registry = ToolRegistry([EchoTool()])
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="",
                tool_calls=[ToolCall(id="c1", name="echo", arguments={"value": "x"})],
                prompt_tokens=100,
                completion_tokens=20,
            ),
            CompletionResult(content="done", prompt_tokens=150, completion_tokens=30),
        ]
    )

    request = make_request(tools=[tool_definition("echo")])
    events = await collect(request, provider, registry)

    usage_events = [event for event in events if event.type == "usage"]
    assert len(usage_events) == 2
    assert usage_events[0].data["totalTokens"] == 120
    assert usage_events[1].data["totalTokens"] == 300

    final = events[-1].data["usage"]
    assert final["promptTokens"] == 250
    assert final["completionTokens"] == 50
    # gpt-4o-mini: 250/1e6*0.15 + 50/1e6*0.60
    assert final["estimatedCostUsd"] == pytest.approx(0.0000675, abs=1e-9)


async def test_unknown_model_costs_nothing_rather_than_failing():
    provider = ScriptedProvider(
        [CompletionResult(content="ok", prompt_tokens=1000, completion_tokens=1000)]
    )
    request = make_request(
        agent=AgentConfig(id="a", name="A", model="some/unlisted-model", max_iterations=2)
    )
    events = await collect(request, provider, ToolRegistry())

    assert events[-1].type == "run_completed"
    assert events[-1].data["usage"]["estimatedCostUsd"] == 0.0
    assert events[-1].data["usage"]["totalTokens"] == 2000
