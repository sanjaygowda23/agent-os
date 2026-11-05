"""Sub-agent delegation (roadmap Section 6, Section 3 Phase 6).

Section 6:

>        Supervisor
>        /    |    \\
> Researcher Coder Reviewer
>     |        |      |
>   tools    tools  tools
>
> Each agent can have its own system prompt, tools, context and execution.
> The supervisor decides when to delegate and combines results.

Delegation is a **tool**, so the supervisor decides when to use it exactly as
it decides to use any other tool — no separate orchestration mode. Each
sub-agent then runs its own Section 5 loop, with its own system prompt, its
own tools and its own context. The supervisor gets their outputs back as a
tool result and writes the final answer itself; combining is its job, not
this tool's.

Several tasks in one call run **concurrently** (Phase 6: "parallel agent
execution"), which is also why delegation is one tool taking a list rather
than one tool per sub-agent.
"""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Any

from agents.registry import AgentRegistry
from catalog import estimate_cost_usd
from llm_provider import LLMProvider
from schemas import RunRequest, ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError
from tools.browser import sessions as browser_sessions

if TYPE_CHECKING:
    from tools.registry import ToolRegistry

logger = logging.getLogger(__name__)

MAX_PARALLEL_TASKS = 5
MAX_TASK_CHARS = 5_000
# A sub-agent's answer is fed back into the supervisor's context; an unbounded
# one would blow the window.
MAX_RESULT_CHARS = 6_000


class DelegateTool(AgentTool):
    """Run one or more sub-agents and return what they found."""

    name = "delegate"
    default_timeout_ms = 300_000  # sub-agents run their own full loops

    def __init__(
        self,
        *,
        registry: AgentRegistry,
        provider: LLMProvider,
        tool_registry: "ToolRegistry",
        handle: Any,
        parent_request: RunRequest,
        approvals: Any = None,
        embeddings: Any = None,
        retrieval: Any = None,
    ) -> None:
        self._registry = registry
        self._provider = provider
        self._tool_registry = tool_registry
        self._handle = handle
        self._parent = parent_request
        # Forwarded to every sub-agent. Without these a sub-agent silently
        # loses two capabilities its parent has: it cannot use an
        # approval-gated tool (the registry refuses when no gate is reachable)
        # and it gets no memory retrieval.
        self._approvals = approvals
        self._embeddings = embeddings
        self._retrieval = retrieval

        names = registry.names()
        self.description = (
            "Delegate one or more tasks to specialist agents and receive their results. "
            "Pass several tasks in one call to run them at the same time. "
            "You remain responsible for the final answer: combine what they report "
            "rather than forwarding it.\n\n"
            f"Available agents:\n{registry.catalogue()}"
        )
        self.input_schema = {
            "type": "object",
            "properties": {
                "tasks": {
                    "type": "array",
                    "description": (
                        "Tasks to delegate. Independent tasks in one call run in parallel."
                    ),
                    "items": {
                        "type": "object",
                        "properties": {
                            "agent": {
                                "type": "string",
                                "description": "Which agent to use.",
                                "enum": names or None,
                            },
                            "task": {
                                "type": "string",
                                "description": (
                                    "What to do, written so it can be understood without "
                                    "the surrounding conversation."
                                ),
                            },
                        },
                        "required": ["agent", "task"],
                    },
                    "minItems": 1,
                    "maxItems": MAX_PARALLEL_TASKS,
                }
            },
            "required": ["tasks"],
        }
        # Section 7: a sub-agent can use write tools, so delegation is a write.
        self.default_permissions = ToolPermissions(mode="write")
        # Retrying a whole sub-agent run would double the cost of a failure.
        self.default_retry_policy = self.default_retry_policy.model_copy(
            update={"max_attempts": 1}
        )

    # -- validation --------------------------------------------------------

    def _parse_tasks(self, raw: Any) -> list[tuple[str, str]]:
        if not isinstance(raw, list) or not raw:
            raise ToolError("`tasks` must be a non-empty array.")
        if len(raw) > MAX_PARALLEL_TASKS:
            raise ToolError(f"At most {MAX_PARALLEL_TASKS} tasks can be delegated at once.")

        parsed: list[tuple[str, str]] = []

        for entry in raw:
            if not isinstance(entry, dict):
                raise ToolError("Each task must be an object with `agent` and `task`.")

            agent_name = str(entry.get("agent") or "").strip()
            task = str(entry.get("task") or "").strip()

            if not agent_name or not task:
                raise ToolError("Each task needs both `agent` and `task`.")
            if len(task) > MAX_TASK_CHARS:
                raise ToolError(f"A task must be under {MAX_TASK_CHARS} characters.")

            if self._registry.get(agent_name) is None:
                available = ", ".join(self._registry.names()) or "none"
                raise ToolError(f"No agent named '{agent_name}'. Available: {available}")

            # Delegating to itself is the shortest route to an infinite loop,
            # and never what was meant.
            if agent_name == self._parent.agent.name:
                raise ToolError("An agent cannot delegate to itself.")

            parsed.append((agent_name, task))

        return parsed

    # -- execution ---------------------------------------------------------

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        # Checked before any sub-agent starts: exceeding the depth limit is a
        # configuration problem, not something to discover halfway through.
        if context.depth >= self._parent.agent.max_delegation_depth:
            raise ToolError(
                f"Delegation depth limit ({self._parent.agent.max_delegation_depth}) reached. "
                "Complete this task yourself."
            )

        tasks = self._parse_tasks(input.get("tasks"))

        await context.emit_event(
            "delegation_started",
            {
                "iteration": context.iteration,
                "depth": context.depth,
                "tasks": [{"agent": name, "task": task} for name, task in tasks],
            },
        )

        # Phase 6: parallel agent execution.
        outcomes = await asyncio.gather(
            *(
                self._run_sub_agent(name, task, context, index)
                for index, (name, task) in enumerate(tasks)
            ),
            return_exceptions=True,
        )

        results: list[dict[str, Any]] = []

        for (name, task), outcome in zip(tasks, outcomes):
            if isinstance(outcome, BaseException):
                # One sub-agent failing must not lose the others' work. The
                # supervisor is told, and can decide what to do about it.
                logger.warning("Sub-agent '%s' failed: %s", name, outcome)
                results.append(
                    {"agent": name, "task": task, "ok": False, "error": str(outcome)}
                )
            else:
                results.append({"agent": name, "task": task, "ok": True, **outcome})

        await context.emit_event(
            "delegation_completed",
            {
                "iteration": context.iteration,
                "depth": context.depth,
                "results": [
                    {
                        "agent": entry["agent"],
                        "ok": entry["ok"],
                        "iterations": entry.get("iterations", 0),
                        "error": entry.get("error"),
                    }
                    for entry in results
                ],
            },
        )

        succeeded = sum(1 for entry in results if entry["ok"])

        return {
            "results": results,
            "succeeded": succeeded,
            "failed": len(results) - succeeded,
            "note": (
                "Combine these into your own answer. Do not repeat them verbatim."
                if succeeded
                else "Every delegated task failed. Say so rather than inventing an answer."
            ),
        }

    async def _run_sub_agent(
        self, agent_name: str, task: str, context: ToolContext, index: int = 0
    ) -> dict[str, Any]:
        """Run one sub-agent's own Section 5 loop to completion."""
        # Imported here to avoid a cycle: the loop builds this tool.
        from executor.loop import execute_run

        registered = self._registry.get(agent_name)
        assert registered is not None  # validated in _parse_tasks

        sub_request = RunRequest(
            # Distinct per task, so two tasks for the same agent in one call do
            # not share per-run state such as a browser session. The events
            # still land on the parent run's timeline.
            run_id=f"{self._parent.run_id}:{agent_name}:{context.iteration}:{index}",
            workspace_id=self._parent.workspace_id,
            agent=registered.spec.agent,
            # Section 6: its own context. The sub-agent gets the task, not the
            # supervisor's conversation - that is what makes it a separate
            # execution rather than a continuation.
            history=[],
            message=task,
            tools=registered.spec.tools,
            mcp_servers=self._parent.mcp_servers,
            sub_agents=[],  # depth is enforced here rather than by nesting
            depth=context.depth + 1,
            # Everything the control plane stores - approvals, artifacts -
            # attributes to the top-level run, not this composite id.
            root_run_id=self._parent.root,
        )

        output = ""
        iterations = 0
        failure: str | None = None

        try:
            async for event in execute_run(
                sub_request,
                provider=self._provider,
                registry=self._tool_registry,
                # The parent's handle, so cancelling the parent cancels its
                # children rather than orphaning them.
                handle=self._handle,
                # A sub-agent is a full agent: it gets the same approval gate,
                # embeddings and retrieval the parent run has.
                approvals=self._approvals,
                embeddings=self._embeddings,
                retrieval=self._retrieval,
            ):
                if event.type == "run_completed":
                    output = event.data.get("output", "")
                    iterations = event.data.get("iterations", 0)

                    usage = event.data.get("usage") or {}
                    # Section 3 Phase 1 asks for cost tracking of *the run*, and
                    # a sub-agent's tokens are part of what the run cost.
                    context.report_usage(
                        usage.get("promptTokens", 0),
                        usage.get("completionTokens", 0),
                        estimate_cost_usd(
                            registered.spec.agent.model,
                            usage.get("promptTokens", 0),
                            usage.get("completionTokens", 0),
                        ),
                    )

                elif event.type == "run_failed":
                    failure = event.data.get("error", "The sub-agent failed.")
                    iterations = event.data.get("iterations", 0)

                elif event.type == "run_cancelled":
                    failure = "Cancelled."
                    iterations = event.data.get("iterations", 0)
        finally:
            # Browser sessions are keyed by run id, and main.py only closes the
            # top-level run's. Without this a sub-agent's Chromium outlived it
            # until idle reclaim, holding one of the capped session slots.
            await browser_sessions.close(sub_request.run_id)

        if failure is not None:
            raise ToolError(f"{agent_name}: {failure}")

        if len(output) > MAX_RESULT_CHARS:
            output = output[:MAX_RESULT_CHARS] + "\n...[truncated]"

        return {"output": output, "iterations": iterations}
