"""Multi-agent execution (roadmap Section 6, Section 3 Phase 6).

What these check is the part Section 6 is specific about: the supervisor
delegates *and* combines, each sub-agent runs its own loop with its own prompt
and tools, several tasks run in parallel, and results pass back to the
supervisor. Plus the two things that go wrong if nobody guards them —
unbounded recursion, and sub-agent tokens escaping cost tracking.
"""

from __future__ import annotations

import asyncio
import time

import pytest

from agents.registry import ROLE_PROMPTS, AgentRegistry
from executor.loop import execute_run
from executor.runs import RunHandle
from llm_provider import CompletionResult, ContentDelta, LLMProvider, LLMStreamItem
from schemas import (
    AgentConfig,
    Message,
    RunRequest,
    SubAgentSpec,
    ToolCall,
    ToolDefinition,
    ToolPermissions,
)
from tools.base import AgentTool, ToolContext
from tools.registry import ToolRegistry


class RoutedProvider(LLMProvider):
    """Replays scripted turns, keyed by which agent is calling.

    A shared provider is what the real runtime uses: the supervisor and its
    sub-agents all go through one client.
    """

    def __init__(self, scripts: dict[str, list[CompletionResult]]) -> None:
        self._scripts = {name: list(turns) for name, turns in scripts.items()}
        self.calls: dict[str, list[list[Message]]] = {}

    async def stream_chat(self, *, agent, messages, tools):
        self.calls.setdefault(agent.name, []).append([m.model_copy(deep=True) for m in messages])

        turns = self._scripts.get(agent.name)
        if not turns:
            raise AssertionError(f"No scripted turns left for agent '{agent.name}'")

        turn = turns.pop(0)
        if turn.content:
            yield ContentDelta(text=turn.content)
        yield turn


def config(name: str, **overrides) -> AgentConfig:
    defaults = dict(
        id=f"agent-{name}",
        name=name,
        model="openai/gpt-4o-mini",
        max_iterations=5,
        system_prompt=f"You are {name}.",
    )
    defaults.update(overrides)
    return AgentConfig(**defaults)


def supervisor_request(sub_agents: list[SubAgentSpec], **overrides) -> RunRequest:
    defaults = dict(
        run_id="run-1",
        workspace_id="ws-1",
        agent=config("Supervisor", role="supervisor", can_delegate=True),
        message="Research agent frameworks and compare them.",
        tools=[],
        sub_agents=sub_agents,
        depth=0,
    )
    defaults.update(overrides)
    return RunRequest(**defaults)


def sub(name: str, role: str, tools: list[ToolDefinition] | None = None) -> SubAgentSpec:
    return SubAgentSpec(
        agent=config(name, role=role),
        description=f"{role} agent",
        tools=tools or [],
    )


def delegation_call(*tasks: tuple[str, str], call_id: str = "c1") -> CompletionResult:
    return CompletionResult(
        content="",
        tool_calls=[
            ToolCall(
                id=call_id,
                name="delegate",
                arguments={"tasks": [{"agent": a, "task": t} for a, t in tasks]},
            )
        ],
        prompt_tokens=100,
        completion_tokens=20,
    )


async def run(request: RunRequest, provider: LLMProvider, registry: ToolRegistry | None = None):
    handle = RunHandle(request.run_id)
    return [
        event
        async for event in execute_run(
            request, provider=provider, registry=registry or ToolRegistry(), handle=handle
        )
    ]


# ===========================================================================
# Registry
# ===========================================================================


def test_registry_lists_agents_for_the_supervisor():
    registry = AgentRegistry([sub("Ada", "researcher"), sub("Grace", "coder")])

    assert registry.names() == ["Ada", "Grace"]
    catalogue = registry.catalogue()
    assert "Ada (researcher)" in catalogue
    assert "Grace (coder)" in catalogue


def test_catalogue_names_each_agent_s_tools():
    registry = AgentRegistry(
        [sub("Ada", "researcher", tools=[ToolDefinition(name="web_search")])]
    )
    assert "web_search" in registry.catalogue()


def test_every_phase_6_role_has_its_own_prompt():
    """Section 6 gives each agent its own system prompt, not a shared one."""
    for role in ("researcher", "coder", "analyst", "reviewer", "supervisor"):
        assert ROLE_PROMPTS[role].strip()

    assert len({ROLE_PROMPTS[r] for r in ("researcher", "coder", "analyst", "reviewer")}) == 4


def test_an_empty_registry_says_so():
    assert "No sub-agents" in AgentRegistry([]).catalogue()


# ===========================================================================
# Delegation is a tool the supervisor chooses to use
# ===========================================================================


async def test_a_non_delegating_agent_gets_no_delegate_tool():
    provider = RoutedProvider({"Solo": [CompletionResult(content="Done alone.")]})
    request = supervisor_request(
        [sub("Ada", "researcher")],
        agent=config("Solo", can_delegate=False),
    )

    await run(request, provider)

    # The tool is never offered, so the prompt says it has none.
    assert "no tools available" in provider.calls["Solo"][0][0].content.lower()


async def test_delegation_runs_a_sub_agent_and_returns_its_output():
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "Find agent frameworks")),
                CompletionResult(content="Combined: Ada found three frameworks."),
            ],
            "Ada": [CompletionResult(content="LangGraph, CrewAI and AutoGen.")],
        }
    )

    events = await run(supervisor_request([sub("Ada", "researcher")]), provider)
    types = [event.type for event in events]

    assert "delegation_started" in types
    assert "delegation_completed" in types
    assert types[-1] == "run_completed"
    assert events[-1].data["output"].startswith("Combined:")

    # The sub-agent ran its own loop.
    assert "Ada" in provider.calls

    # And its output came back to the supervisor as a tool result.
    tool_message = provider.calls["Supervisor"][1][-1]
    assert tool_message.role == "tool"
    assert "LangGraph" in tool_message.content


async def test_a_sub_agent_gets_its_own_prompt_and_not_the_parent_conversation():
    """Section 6: its own system prompt and its own context."""
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "Find agent frameworks")),
                CompletionResult(content="Done."),
            ],
            "Ada": [CompletionResult(content="Found them.")],
        }
    )

    request = supervisor_request(
        [sub("Ada", "researcher")],
        history=[Message(role="user", content="a secret from an earlier turn")],
    )
    await run(request, provider)

    ada_messages = provider.calls["Ada"][0]

    assert ada_messages[0].role == "system"
    assert "You are Ada." in ada_messages[0].content
    # The task, not the supervisor's conversation.
    assert ada_messages[-1].content == "Find agent frameworks"
    assert not any("secret" in message.content for message in ada_messages)


# ===========================================================================
# Parallel execution (Phase 6)
# ===========================================================================


async def test_tasks_in_one_call_run_concurrently():
    class SlowProvider(RoutedProvider):
        async def stream_chat(self, *, agent, messages, tools):
            if agent.name != "Supervisor":
                await asyncio.sleep(0.4)
            async for item in super().stream_chat(agent=agent, messages=messages, tools=tools):
                yield item

    provider = SlowProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "one"), ("Grace", "two"), ("Alan", "three")),
                CompletionResult(content="All three reported."),
            ],
            "Ada": [CompletionResult(content="A")],
            "Grace": [CompletionResult(content="B")],
            "Alan": [CompletionResult(content="C")],
        }
    )

    request = supervisor_request(
        [sub("Ada", "researcher"), sub("Grace", "coder"), sub("Alan", "analyst")]
    )

    started = time.monotonic()
    events = await run(request, provider)
    elapsed = time.monotonic() - started

    assert events[-1].type == "run_completed"
    # Sequential would be ~1.2s; concurrent is ~0.4s.
    assert elapsed < 0.9, f"sub-agents did not run in parallel (took {elapsed:.2f}s)"

    completed = next(e for e in events if e.type == "delegation_completed")
    assert len(completed.data["results"]) == 3
    assert all(entry["ok"] for entry in completed.data["results"])


async def test_one_failing_sub_agent_does_not_lose_the_others():
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "one"), ("Grace", "two")),
                CompletionResult(content="Ada succeeded, Grace did not."),
            ],
            "Ada": [CompletionResult(content="Found it.")],
            # Grace calls a tool that does not exist, forever, and runs out.
            "Grace": [
                CompletionResult(
                    content="",
                    tool_calls=[ToolCall(id=f"g{i}", name="nope", arguments={})],
                )
                for i in range(10)
            ],
        }
    )

    request = supervisor_request(
        [sub("Ada", "researcher"), sub("Grace", "coder")],
    )
    events = await run(request, provider)

    completed = next(e for e in events if e.type == "delegation_completed")
    outcomes = {entry["agent"]: entry["ok"] for entry in completed.data["results"]}

    assert outcomes["Ada"] is True
    assert outcomes["Grace"] is False
    # The supervisor still produced an answer.
    assert events[-1].type == "run_completed"


# ===========================================================================
# Guards
# ===========================================================================


async def test_an_agent_cannot_delegate_to_itself():
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Supervisor", "do it yourself")),
                CompletionResult(content="Understood, I will do it myself."),
            ]
        }
    )

    request = supervisor_request([sub("Supervisor", "supervisor")])
    events = await run(request, provider)

    result = next(e for e in events if e.type == "tool_result")
    assert result.data["ok"] is False
    assert "cannot delegate to itself" in result.data["error"]


async def test_an_unknown_agent_is_refused_with_the_roster():
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Nobody", "task")),
                CompletionResult(content="I will ask Ada instead."),
            ]
        }
    )

    events = await run(supervisor_request([sub("Ada", "researcher")]), provider)

    result = next(e for e in events if e.type == "tool_result")
    assert result.data["ok"] is False
    # Refused by the schema check (the agent name is an enum of the roster),
    # before the delegate tool's own check; either way the model is told the
    # name it used and the names it may use.
    assert "'Nobody'" in result.data["error"]
    assert "Ada" in result.data["error"]


async def test_delegation_depth_is_bounded():
    """A supervisor delegating to a supervisor must terminate."""
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Deputy", "delegate further")),
                CompletionResult(content="Stopped nesting."),
            ],
            # Deputy is at depth 1 and its own limit is 1, so its delegate
            # call is refused rather than recursing.
            "Deputy": [
                CompletionResult(
                    content="",
                    tool_calls=[
                        ToolCall(
                            id="d1",
                            name="delegate",
                            arguments={"tasks": [{"agent": "Ada", "task": "go deeper"}]},
                        )
                    ],
                ),
                CompletionResult(content="I did it myself."),
            ],
        }
    )

    deputy = SubAgentSpec(
        agent=config("Deputy", role="supervisor", can_delegate=True, max_delegation_depth=1),
        description="deputy supervisor",
    )
    request = supervisor_request([deputy, sub("Ada", "researcher")])

    events = await run(request, provider)

    assert events[-1].type == "run_completed"
    # Ada was never reached: the depth limit stopped the second hop.
    assert "Ada" not in provider.calls


async def test_too_many_parallel_tasks_are_refused():
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(*[("Ada", f"task {i}") for i in range(6)]),
                CompletionResult(content="I will do fewer at once."),
            ]
        }
    )

    events = await run(supervisor_request([sub("Ada", "researcher")]), provider)

    result = next(e for e in events if e.type == "tool_result")
    assert result.data["ok"] is False
    assert "at most 5" in result.data["error"].lower()
    # The refusal names the limit; it does not repeat all six tasks back.
    assert "task 3" not in result.data["error"]


# ===========================================================================
# Section 7 and cost tracking
# ===========================================================================


async def test_delegation_is_a_write_tool():
    """A sub-agent may use write tools, so delegating is not a read."""
    from agents.supervisor import DelegateTool

    tool = DelegateTool(
        registry=AgentRegistry([sub("Ada", "researcher")]),
        provider=RoutedProvider({}),
        tool_registry=ToolRegistry(),
        handle=RunHandle("r"),
        parent_request=supervisor_request([sub("Ada", "researcher")]),
    )

    assert tool.default_permissions.mode == "write"
    # Retrying a whole sub-agent run would double the cost of a failure.
    assert tool.default_retry_policy.max_attempts == 1


async def test_sub_agent_tokens_are_counted_in_the_parent_run():
    """Phase 1 tracks what the run cost, and a sub-agent's tokens are part of it."""
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "research")),
                CompletionResult(content="Done.", prompt_tokens=200, completion_tokens=40),
            ],
            "Ada": [
                CompletionResult(content="Findings.", prompt_tokens=500, completion_tokens=150)
            ],
        }
    )

    events = await run(supervisor_request([sub("Ada", "researcher")]), provider)
    total = events[-1].data["usage"]["totalTokens"]

    # Supervisor 100+20 and 200+40, plus Ada's 500+150.
    assert total == 1010
    assert events[-1].data["usage"]["estimatedCostUsd"] > 0


async def test_sub_agent_tools_run_through_the_ordinary_registry():
    """Section 6 gives each agent its own tools; Section 7 still governs them."""
    calls: list[dict] = []

    class Recorder(AgentTool):
        name = "record"
        description = "Record something."
        input_schema = {"type": "object", "properties": {}}

        async def execute(self, input: dict, context: ToolContext) -> str:
            calls.append({"agent": context.agent_id, "depth": context.depth})
            return "recorded"

    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "use your tool")),
                CompletionResult(content="Ada used it."),
            ],
            "Ada": [
                CompletionResult(
                    content="",
                    tool_calls=[ToolCall(id="t1", name="record", arguments={})],
                ),
                CompletionResult(content="Recorded."),
            ],
        }
    )

    request = supervisor_request(
        [sub("Ada", "researcher", tools=[ToolDefinition(name="record")])]
    )
    events = await run(request, provider, registry=ToolRegistry([Recorder()]))

    assert events[-1].type == "run_completed"
    assert len(calls) == 1
    # The sub-agent ran one level down from the supervisor.
    assert calls[0]["agent"] == "agent-Ada"
    assert calls[0]["depth"] == 1


async def test_cancelling_the_parent_cancels_its_sub_agents():
    provider = RoutedProvider(
        {
            "Supervisor": [delegation_call(("Ada", "long task"))],
            "Ada": [CompletionResult(content="never finishes")],
        }
    )

    request = supervisor_request([sub("Ada", "researcher")])
    handle = RunHandle(request.run_id)

    events = []
    async for event in execute_run(
        request, provider=provider, registry=ToolRegistry(), handle=handle
    ):
        events.append(event)
        if event.type == "delegation_started":
            handle.cancel()

    assert events[-1].type == "run_cancelled"


async def test_a_sub_agent_inherits_the_approval_gate():
    """A sub-agent is a full agent, not a reduced one.

    Without the gate forwarded, the registry refuses every approval-gated tool
    with "no approval gate is available" — so a supervisor could never delegate
    work that needs a human decision, which is exactly what Section 11's demo
    asks for.
    """
    from executor.approvals import ApprovalDecision

    asked: list[str] = []

    class Gated(AgentTool):
        name = "gated"
        input_schema = {"type": "object", "properties": {}}
        default_permissions = ToolPermissions(mode="write")

        def __init__(self) -> None:
            self.ran = False

        async def execute(self, input: dict, context: ToolContext) -> str:
            self.ran = True
            return "did the thing"

    class Gate:
        async def request(self, **kwargs):
            asked.append(kwargs["tool_name"])
            return "approval-1"

        async def wait(self, approval_id, handle=None):
            return ApprovalDecision(approved=True, status="approved")

    tool = Gated()
    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Writer", "produce the report")),
                CompletionResult(content="Done."),
            ],
            "Writer": [
                CompletionResult(
                    content="",
                    tool_calls=[ToolCall(id="w1", name="gated", arguments={})],
                ),
                CompletionResult(content="Report written."),
            ],
        }
    )

    request = supervisor_request(
        [
            SubAgentSpec(
                agent=config("Writer"),
                description="writes reports",
                tools=[
                    ToolDefinition(
                        name="gated",
                        permissions=ToolPermissions(mode="write", requires_approval=True),
                    )
                ],
            )
        ]
    )

    handle = RunHandle(request.run_id)
    events = [
        event
        async for event in execute_run(
            request,
            provider=provider,
            registry=ToolRegistry([tool]),
            handle=handle,
            approvals=Gate(),
        )
    ]

    assert events[-1].type == "run_completed"
    # The gate was consulted, and the tool actually ran.
    assert asked == ["gated"]
    assert tool.ran is True


# ===========================================================================
# Per-run state keyed by run id
# ===========================================================================


async def test_parallel_tasks_for_one_agent_get_their_own_browser_session(monkeypatch):
    """Browser sessions are keyed by run id, and main.py closes only the
    top-level run's. Each sub-agent must close its own, and two tasks for the
    same agent must not share one - the first to finish would close the page
    the other is still using.
    """
    import agents.supervisor as supervisor

    closed: list[str] = []

    async def close(run_id: str) -> None:
        closed.append(run_id)

    monkeypatch.setattr(supervisor.browser_sessions, "close", close)

    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "first"), ("Ada", "second")),
                CompletionResult(content="Both done."),
            ],
            "Ada": [CompletionResult(content="one"), CompletionResult(content="two")],
        }
    )

    events = await run(supervisor_request([sub("Ada", "researcher")]), provider)

    assert events[-1].type == "run_completed"
    assert sorted(closed) == ["run-1:Ada:1:0", "run-1:Ada:1:1"]


async def test_a_failed_sub_agent_still_closes_its_browser_session(monkeypatch):
    import agents.supervisor as supervisor

    closed: list[str] = []

    async def close(run_id: str) -> None:
        closed.append(run_id)

    monkeypatch.setattr(supervisor.browser_sessions, "close", close)

    provider = RoutedProvider(
        {
            "Supervisor": [
                delegation_call(("Ada", "fail")),
                CompletionResult(content="Ada failed."),
            ],
            # No scripted turns: Ada's run fails on its first model call.
            "Ada": [],
        }
    )

    events = await run(supervisor_request([sub("Ada", "researcher")]), provider)

    assert events[-1].type == "run_completed"
    assert closed == ["run-1:Ada:1:0"]


async def test_memory_save_in_a_sub_agent_records_the_root_run():
    """A sub-agent's own run id is composite and not a row in `runs`; the
    control plane validates sourceRunId as a UUID and refused it, so a
    delegated agent could never save a memory.
    """
    from memory.embeddings import HashingEmbeddings
    from tools.knowledge import MemorySaveTool

    saved: list[dict] = []

    class Retrieval:
        async def save_memory(self, **kwargs):
            saved.append(kwargs)
            return "memory-1"

    tool = MemorySaveTool(embeddings=HashingEmbeddings(), retrieval=Retrieval())
    context = ToolContext(
        run_id="11111111-1111-1111-1111-111111111111:Ada:1:0",
        workspace_id="ws-1",
        agent_id="agent-Ada",
        iteration=1,
        root_run_id="11111111-1111-1111-1111-111111111111",
    )

    result = await tool.execute({"content": "The user prefers PDF reports."}, context)

    assert result["memoryId"] == "memory-1"
    assert saved[0]["source_run_id"] == "11111111-1111-1111-1111-111111111111"
