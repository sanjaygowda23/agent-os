"""The agent execution loop (roadmap Section 5).

    User message -> build context -> call LLM -> if tool call: execute tool
                 -> append tool result -> call LLM again -> repeat until final response

Section 5 asks for this loop to be implemented *directly*, "rather than hiding
the important behavior behind a high-level framework." So it is written out
here, in one function, meant to be read top to bottom. There is no agent
framework underneath it - only an HTTP client to the model and a tool registry.

Every step emits a `StreamEvent`. Those events are the run's timeline: the API
persists each one as a `run_events` row, and the Section 12 live timeline is
rendered from them. Nothing the loop does is invisible.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import AsyncIterator
from typing import Any

from agents.registry import AgentRegistry
from agents.supervisor import DelegateTool
from catalog import estimate_cost_usd
from context.builder import build_context, retrieve_memories
from executor.approvals import ApprovalGate
from executor.runs import RunCancelled, RunHandle
from llm_provider import CompletionResult, ContentDelta, LLMError, LLMProvider
from memory.embeddings import EmbeddingProvider
from memory.store import MemoryHit, RetrievalClient
from schemas import Message, RunRequest, StreamEvent, ToolCall, ToolDefinition, Usage
from tools.base import ToolContext
from tools.registry import ToolRegistry

logger = logging.getLogger(__name__)

# Tool output is fed back to the model as text; an unbounded result would
# blow the context window.
MAX_TOOL_RESULT_CHARS = 8_000

# A model can degenerate into repeating one call until it hits its output
# limit - gpt-4o-mini once emitted 248 identical `delegate` calls in a single
# turn, and every one of them spawned sub-agents. Identical calls within a
# turn run once, and no turn runs more than this many.
MAX_TOOL_CALLS_PER_TURN = 10

# Sent on the last allowed iteration, with tools withheld.
FINAL_TURN_NOTICE = (
    "This is your final step: no more tools can be called. Write your final answer "
    "now using only the tool results above. Where information could not be obtained, "
    "say so explicitly - do not fill gaps with estimates or remembered figures."
)


class _Sequencer:
    """Monotonic event numbering. Becomes run_events.seq."""

    def __init__(self) -> None:
        self._next = 0

    def event(self, type_: str, data: dict[str, Any]) -> StreamEvent:
        event = StreamEvent(seq=self._next, type=type_, data=data)
        self._next += 1
        return event


def _serialise_tool_result(result: Any) -> str:
    """Render a tool result for the model."""
    if isinstance(result, str):
        text = result
    else:
        try:
            text = json.dumps(result, ensure_ascii=False, default=str)
        except (TypeError, ValueError):
            text = str(result)

    if len(text) > MAX_TOOL_RESULT_CHARS:
        return text[:MAX_TOOL_RESULT_CHARS] + "\n...[truncated]"
    return text


async def execute_run(
    request: RunRequest,
    *,
    provider: LLMProvider,
    registry: ToolRegistry,
    handle: RunHandle,
    embeddings: EmbeddingProvider | None = None,
    retrieval: RetrievalClient | None = None,
    approvals: ApprovalGate | None = None,
) -> AsyncIterator[StreamEvent]:
    """Run one agent execution, streaming its timeline."""
    seq = _Sequencer()
    agent = request.agent
    usage = Usage()

    # Tools may contribute to the timeline and to the run's usage. Only
    # delegation does today (Section 6); without these, sub-agent activity
    # would be invisible and its tokens uncounted.
    pending_events: list[StreamEvent] = []

    async def emit_from_tool(type_: str, data: dict[str, Any]) -> None:
        pending_events.append(seq.event(type_, data))

    def add_usage_from_tool(prompt_tokens: int, completion_tokens: int, cost: float) -> None:
        usage.add(prompt_tokens, completion_tokens, cost)

    # Section 6: a supervisor gets a `delegate` tool over the agents it may
    # delegate to. It is an ordinary tool, so the model decides when to use it
    # and it goes through the same Section 7 policy path as any other.
    if request.agent.can_delegate and request.sub_agents:
        agent_registry = AgentRegistry(request.sub_agents)
        delegate = DelegateTool(
            registry=agent_registry,
            provider=provider,
            tool_registry=registry,
            handle=handle,
            parent_request=request,
            approvals=approvals,
            embeddings=embeddings,
            retrieval=retrieval,
        )
        registry = registry.with_tools([delegate])
        request = request.model_copy(
            update={
                "tools": [
                    *request.tools,
                    ToolDefinition(
                        name=delegate.name,
                        description=delegate.description,
                        input_schema=delegate.input_schema,
                        permissions=delegate.default_permissions,
                        timeout_ms=delegate.default_timeout_ms,
                        retry_policy=delegate.default_retry_policy,
                    ),
                ]
            }
        )

    # Only tools this runtime can actually execute are advertised to the model.
    tools: list[ToolDefinition] = registry.definitions_for(request.tools)
    tools_by_name = {tool.name: tool for tool in tools}

    # --- build context (Section 5, step 1) --------------------------------
    #
    # Section 1: "memory provides context". Retrieval never raises - a run
    # must not fail because the embedding server is briefly unavailable.
    memories: list[MemoryHit] = []
    if embeddings is not None and retrieval is not None:
        memories = await retrieve_memories(
            workspace_id=request.workspace_id,
            agent_id=agent.id,
            query=request.message,
            embeddings=embeddings,
            retrieval=retrieval,
        )

    messages: list[Message] = build_context(
        agent=agent,
        history=request.history,
        user_message=request.message,
        tools=tools,
        memories=memories,
    )

    yield seq.event(
        "run_started",
        {
            "agentId": agent.id,
            "model": agent.model,
            "iteration": 0,
            "memoriesRecalled": len(memories),
        },
    )

    iteration = 0

    try:
        while iteration < agent.max_iterations:
            iteration += 1
            handle.raise_if_cancelled()

            yield seq.event(
                "planning",
                {
                    "iteration": iteration,
                    "message": (
                        "Calling the model"
                        if iteration == 1
                        else "Reconsidering with the tool results"
                    ),
                },
            )

            # --- call LLM (Section 5, step 2) -----------------------------
            completion: CompletionResult | None = None

            # The last allowed iteration is for answering. Without this a
            # model that keeps calling tools - often re-trying one that is
            # down - reaches the limit and the run ends with no answer at all,
            # discarding everything it gathered. Tools are withheld and the
            # model is told to answer with what it has.
            final_turn = bool(tools) and agent.max_iterations > 1 and iteration == agent.max_iterations
            call_tools = [] if final_turn else tools
            call_messages = (
                [*messages, Message(role="system", content=FINAL_TURN_NOTICE)]
                if final_turn
                else messages
            )

            async for item in provider.stream_chat(agent=agent, messages=call_messages, tools=call_tools):
                if isinstance(item, ContentDelta):
                    handle.raise_if_cancelled()
                    yield seq.event(
                        "message_delta",
                        {"iteration": iteration, "delta": item.text},
                    )
                else:
                    completion = item

            if completion is None:
                raise LLMError("The provider returned no completion.")

            # Phase 1: token and estimated cost tracking, per call.
            cost = estimate_cost_usd(
                agent.model, completion.prompt_tokens, completion.completion_tokens
            )
            usage.add(completion.prompt_tokens, completion.completion_tokens, cost)

            yield seq.event(
                "usage",
                {
                    "iteration": iteration,
                    "promptTokens": usage.prompt_tokens,
                    "completionTokens": usage.completion_tokens,
                    "totalTokens": usage.total_tokens,
                    "estimatedCostUsd": usage.estimated_cost_usd,
                },
            )

            tool_calls, dropped = _bound_tool_calls(completion.tool_calls)
            if dropped:
                logger.warning(
                    "Run %s: dropped %d of %d tool calls in iteration %d "
                    "(duplicates, or over the per-turn limit of %d)",
                    request.run_id,
                    dropped,
                    len(completion.tool_calls),
                    iteration,
                    MAX_TOOL_CALLS_PER_TURN,
                )

            yield seq.event(
                "message_completed",
                {
                    "iteration": iteration,
                    "content": completion.content,
                    "toolCalls": [call.model_dump() for call in tool_calls] or None,
                    **({"droppedToolCalls": dropped} if dropped else {}),
                },
            )

            # --- no tool call: this is the final response -----------------
            if not tool_calls:
                yield seq.event(
                    "run_completed",
                    {
                        "output": completion.content,
                        "iterations": iteration,
                        "usage": {
                            "promptTokens": usage.prompt_tokens,
                            "completionTokens": usage.completion_tokens,
                            "totalTokens": usage.total_tokens,
                            "estimatedCostUsd": usage.estimated_cost_usd,
                        },
                    },
                )
                return

            # The assistant's tool-calling turn joins the conversation before
            # the results do - the model must see what it asked for. Only the
            # calls that will run go in: every one needs an answer, and
            # providers cap how many a single message may carry.
            messages.append(
                Message(
                    role="assistant",
                    content=completion.content,
                    tool_calls=tool_calls,
                )
            )

            # --- execute tools, append results (Section 5, step 3) --------
            for call in tool_calls:
                handle.raise_if_cancelled()

                async for event in _run_tool_call(
                    call,
                    seq=seq,
                    iteration=iteration,
                    request=request,
                    tools_by_name=tools_by_name,
                    registry=registry,
                    messages=messages,
                    emit=emit_from_tool,
                    add_usage=add_usage_from_tool,
                    approvals=approvals,
                    handle=handle,
                ):
                    yield event

                # Events a tool emitted while running, in the order it made
                # them, once its own tool_result has been reported.
                while pending_events:
                    yield pending_events.pop(0)

            # --- and round again (Section 5, step 4) ----------------------

        # Loop bound reached without a final answer.
        yield seq.event(
            "run_failed",
            {
                "error": f"Stopped after {agent.max_iterations} iterations without a final answer.",
                "iterations": iteration,
            },
        )

    except RunCancelled:
        yield seq.event("run_cancelled", {"iterations": iteration})

    except LLMError as error:
        logger.warning("Run %s failed: %s", request.run_id, error)
        yield seq.event("run_failed", {"error": str(error), "iterations": iteration})

    except Exception as error:  # noqa: BLE001 - a run must always terminate visibly
        logger.exception("Run %s crashed", request.run_id)
        yield seq.event(
            "run_failed",
            {"error": f"Runtime error: {error}", "iterations": iteration},
        )


def _bound_tool_calls(calls: list[ToolCall]) -> tuple[list[ToolCall], int]:
    """Drop repeated calls (same tool, same arguments) and cap the rest.

    Returns the calls to run and how many were dropped.
    """
    kept: list[ToolCall] = []
    seen: set[str] = set()

    for call in calls:
        key = call.name + "\x00" + json.dumps(call.arguments, sort_keys=True, default=str)
        if key in seen:
            continue
        seen.add(key)
        kept.append(call)

    kept = kept[:MAX_TOOL_CALLS_PER_TURN]
    return kept, len(calls) - len(kept)


async def _run_tool_call(
    call: ToolCall,
    *,
    seq: _Sequencer,
    iteration: int,
    request: RunRequest,
    tools_by_name: dict[str, ToolDefinition],
    registry: ToolRegistry,
    messages: list[Message],
    emit: Any = None,
    add_usage: Any = None,
    approvals: ApprovalGate | None = None,
    handle: RunHandle | None = None,
) -> AsyncIterator[StreamEvent]:
    """Execute one tool call, emit its events, and append its result.

    A failure here is reported to the model as a tool result rather than
    ending the run - recovering from a bad call is the model's job.
    """
    yield seq.event(
        "tool_call",
        {
            "iteration": iteration,
            "toolCallId": call.id,
            "name": call.name,
            "arguments": call.arguments,
        },
    )

    definition = tools_by_name.get(call.name)
    started = time.monotonic()

    # Section 7's approval gate, bound to this specific call. Emitting from
    # here rather than from the registry keeps the timeline's ordering honest:
    # `approval_requested` lands between the tool_call and its result, which
    # is exactly when the run is paused.
    approval_hook = None

    if approvals is not None:

        async def approval_hook(tool_name: str, arguments: Any, tool_call_id: str):
            approval_id = await approvals.request(
                workspace_id=request.workspace_id,
                # The parent run: a sub-agent's own id is composite and has
                # no row in `runs`, so the control plane would reject it.
                run_id=request.root,
                tool_call_id=tool_call_id or call.id,
                tool_name=tool_name,
                arguments=arguments,
            )

            if emit is not None:
                await emit(
                    "approval_requested",
                    {
                        "iteration": iteration,
                        "toolCallId": tool_call_id or call.id,
                        "name": tool_name,
                        "approvalId": approval_id,
                    },
                )

            # With the run's handle, so Stop works while the run is paused
            # here rather than only after a decision or the timeout.
            decision = await approvals.wait(approval_id, handle=handle)

            if emit is not None:
                await emit(
                    "approval_resolved",
                    {
                        "iteration": iteration,
                        "toolCallId": tool_call_id or call.id,
                        "approved": decision.approved,
                        "status": decision.status,
                        "decidedBy": decision.decided_by,
                    },
                )

            return decision

    if definition is None:
        # The model invented a tool, or asked for one that was filtered out.
        ok = False
        payload: Any = None
        error: str | None = f"Unknown tool: {call.name}"
    else:
        outcome = await registry.execute(
            definition=definition,
            arguments=call.arguments,
            context=ToolContext(
                run_id=request.run_id,
                workspace_id=request.workspace_id,
                agent_id=request.agent.id,
                iteration=iteration,
                emit=emit,
                add_usage=add_usage,
                depth=request.depth,
                root_run_id=request.root,
                tool_call_id=call.id,
                request_approval=approval_hook,
            ),
        )
        ok = outcome.ok
        payload = outcome.result
        error = outcome.error

    duration_ms = int((time.monotonic() - started) * 1000)

    yield seq.event(
        "tool_result",
        {
            "iteration": iteration,
            "toolCallId": call.id,
            "name": call.name,
            "ok": ok,
            "result": payload if ok else None,
            "error": error,
            "durationMs": duration_ms,
        },
    )

    messages.append(
        Message(
            role="tool",
            content=_serialise_tool_result(payload) if ok else f"Error: {error}",
            tool_call_id=call.id,
            name=call.name,
        )
    )
