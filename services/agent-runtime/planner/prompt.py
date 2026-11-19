"""System prompt assembly (roadmap Section 2: the "Planner / LLM" box).

Section 6 gives each agent its own system prompt. What the planner adds around
it is the operating contract for the Section 5 loop: how to use tools, and when
to stop.
"""

from __future__ import annotations

from datetime import datetime, timezone

from schemas import AgentConfig, ToolDefinition

_LOOP_CONTRACT = """\
You are running inside an agent runtime that executes a tool-calling loop.

- Call a tool when you need information or an action you cannot perform yourself.
- You will be given each tool's result and then asked to continue.
- When you have what you need, answer directly and stop calling tools.
- Never claim you performed an action unless a tool result confirms it."""

_WRITE_TOOL_NOTICE = """\
Some tools modify state or affect the outside world. Use them only when the \
request clearly calls for it, and never speculatively."""

# Section 6: "The supervisor decides when to delegate and combines results."
# Both halves matter - an agent that delegates and then forwards raw output
# has not combined anything.
_SUPERVISOR_NOTICE = """\
You can delegate to other agents with the `delegate` tool. Send independent \
tasks in a single call so they run at the same time.

The final answer is yours to write. Read what the agents report, reconcile any \
disagreement, and answer in your own words - do not paste their output back \
unchanged."""


def format_clock(now: datetime) -> str:
    """The runtime clock, stated so the model cannot fall back on its training date.

    Without this a model dates its answers to its training cutoff and searches
    for "latest results, <year it remembers>".
    """
    now = now.astimezone(timezone.utc)
    return (
        f"Current date and time (runtime clock): {now:%A, %d %B %Y, %H:%M} UTC "
        f"({now:%Y-%m-%d}). Use this as today's date. What you know from training "
        "may be out of date: when a question depends on recent facts, get them "
        "from a tool and say how old they are."
    )


def build_system_prompt(
    agent: AgentConfig,
    tools: list[ToolDefinition],
    *,
    now: datetime | None = None,
) -> str:
    """Compose the system message for a run.

    The agent's own prompt leads, so the operator's instructions take
    precedence over the runtime's boilerplate.
    """
    sections: list[str] = []

    if agent.system_prompt.strip():
        sections.append(agent.system_prompt.strip())

    sections.append(format_clock(now or datetime.now(timezone.utc)))

    if tools:
        sections.append(_LOOP_CONTRACT)

        if any(tool.name == "delegate" for tool in tools):
            sections.append(_SUPERVISOR_NOTICE)

        # Section 7 keeps read and destructive/write operations distinct; the
        # model is told which is which.
        if any(tool.permissions.mode == "write" for tool in tools):
            sections.append(_WRITE_TOOL_NOTICE)
    else:
        sections.append("You have no tools available. Answer from your own knowledge.")

    return "\n\n".join(sections)
