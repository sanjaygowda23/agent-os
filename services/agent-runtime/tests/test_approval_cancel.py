"""Stopping a run while it waits for a human approval.

Before this, the approval wait only polled for a decision, so a run paused at
a gated tool call could not be cancelled until someone decided or the
fifteen-minute timeout passed.
"""

from __future__ import annotations

import asyncio

import httpx
import pytest

from config import Settings
from executor.approvals import ApprovalGate
from executor.loop import execute_run
from executor.runs import RunCancelled, RunHandle
from llm_provider import CompletionResult
from schemas import AgentConfig, RunRequest, ToolCall, ToolDefinition, ToolPermissions
from tools.base import AgentTool, ToolContext
from tools.registry import ToolRegistry

API = "http://api.test"


def settings(**overrides) -> Settings:
    defaults = dict(
        api_internal_url=API,
        internal_api_token="t",
        approval_poll_interval_s=30.0,  # long, so only a cancel can end the wait quickly
        approval_timeout_s=600.0,
    )
    defaults.update(overrides)
    return Settings(**defaults)


def gate_answering(status: str) -> tuple[ApprovalGate, list[httpx.Request]]:
    """A gate whose control plane always reports `status`, recording polls."""
    polls: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        polls.append(request)
        return httpx.Response(200, json={"status": status, "decidedBy": "u"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
    return ApprovalGate(settings(), client=client), polls


async def test_a_cancel_ends_the_approval_wait_promptly():
    gate, polls = gate_answering("pending")
    handle = RunHandle("run-1")

    waiting = asyncio.create_task(gate.wait("ap-1", handle=handle))
    await asyncio.sleep(0.05)  # it has polled once and is sleeping
    assert len(polls) == 1
    handle.cancel()

    # The poll interval is 30 s; only the cancel can end this inside 2 s.
    with pytest.raises(RunCancelled):
        await asyncio.wait_for(waiting, timeout=2)


async def test_an_already_cancelled_run_does_not_poll():
    gate, polls = gate_answering("pending")
    handle = RunHandle("run-1")
    handle.cancel()

    with pytest.raises(RunCancelled):
        await gate.wait("ap-1", handle=handle)

    assert polls == []


async def test_a_decision_still_ends_the_wait_with_a_handle():
    gate, _ = gate_answering("approved")

    decision = await gate.wait("ap-1", handle=RunHandle("run-1"))

    assert decision.approved is True


# ---------------------------------------------------------------------------
# Through the loop: the run ends as cancelled, and the tool never runs
# ---------------------------------------------------------------------------


class Gated(AgentTool):
    name = "send_email"
    input_schema = {"type": "object", "properties": {}}
    default_permissions = ToolPermissions(mode="write")

    def __init__(self) -> None:
        self.ran = False

    async def execute(self, input: dict, context: ToolContext) -> str:
        self.ran = True
        return "sent"


class ScriptedProvider:
    def __init__(self, turns: list[CompletionResult]) -> None:
        self._turns = list(turns)

    async def stream_chat(self, **_kwargs):
        yield self._turns.pop(0)


class WaitingGate:
    """Never decides; waits the way the real gate does."""

    async def request(self, **_kwargs) -> str:
        return "ap-1"

    async def wait(self, approval_id, handle=None):
        while True:
            await handle.sleep_unless_cancelled(30)


async def test_stop_during_an_approval_cancels_the_run_and_the_tool_never_runs():
    tool = Gated()
    request = RunRequest(
        run_id="run-1",
        workspace_id="ws",
        agent=AgentConfig(id="a", name="Agent", system_prompt="", model="m"),
        message="email the team",
        tools=[
            ToolDefinition(
                name="send_email",
                permissions=ToolPermissions(mode="write", requires_approval=True),
            )
        ],
    )
    provider = ScriptedProvider(
        [
            CompletionResult(
                content="", tool_calls=[ToolCall(id="c1", name="send_email", arguments={})]
            ),
        ]
    )
    handle = RunHandle(request.run_id)

    events = []

    async def collect():
        async for event in execute_run(
            request,
            provider=provider,
            registry=ToolRegistry([tool]),
            handle=handle,
            approvals=WaitingGate(),
        ):
            events.append(event)

    running = asyncio.create_task(collect())
    for _ in range(100):
        if any(e.type == "approval_requested" for e in events):
            break
        await asyncio.sleep(0.01)
    handle.cancel()
    await asyncio.wait_for(running, timeout=2)

    assert events[-1].type == "run_cancelled"
    assert tool.ran is False
    # Cancelling is not reported to the model as a denied tool call.
    assert not any(e.type == "tool_result" for e in events)
