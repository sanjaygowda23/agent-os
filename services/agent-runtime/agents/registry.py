"""Agent registry (roadmap Section 3, Phase 6).

Which agents a run may delegate to. The list arrives with the request — agents
are workspace-scoped and the API is the only thing that knows which workspace
a run belongs to, exactly as with MCP servers.

Section 3 Phase 6 names researcher, coder, analyst and reviewer. The role is
what the supervisor sees when choosing whom to delegate to, so the descriptions
here are written to be read by a model, not a person.
"""

from __future__ import annotations

from dataclasses import dataclass

from schemas import AgentRole, SubAgentSpec

ROLE_DESCRIPTIONS: dict[AgentRole, str] = {
    "supervisor": "Plans work and delegates it to other agents, then combines their results.",
    "researcher": "Gathers information from the web and the knowledge base, and reports findings.",
    "coder": "Writes, reads and runs code.",
    "analyst": "Compares and evaluates information, and draws conclusions from it.",
    "reviewer": "Checks work for errors, gaps and unsupported claims.",
    "custom": "A general-purpose agent.",
}

# Default system prompts, used when an operator has not written their own.
# Each is written for one job, because Section 6 gives every agent its own
# system prompt rather than one prompt with a role label attached.
ROLE_PROMPTS: dict[AgentRole, str] = {
    "supervisor": (
        "You coordinate a team of specialist agents.\n\n"
        "Break the request into tasks, delegate each to the agent best suited to it, "
        "and then write the final answer yourself by combining what they report.\n"
        "Delegate tasks that can run at the same time in a single call, so they run in "
        "parallel.\n"
        "Do not do a specialist's work yourself if one is available. Do not simply "
        "forward their output - reconcile it, resolve disagreements, and say so when "
        "they conflict."
    ),
    "researcher": (
        "You find information and report it accurately.\n\n"
        "Search before you answer. Cite where each fact came from. "
        "If the sources disagree or you cannot find something, say so plainly rather "
        "than filling the gap."
    ),
    "coder": (
        "You write and run code.\n\n"
        "Prefer running code to reasoning about what it would do. "
        "Show the code you ran and what it produced."
    ),
    "analyst": (
        "You compare options and draw conclusions.\n\n"
        "Be explicit about your criteria. Distinguish what the evidence shows from "
        "what you infer, and state the strongest case against your own conclusion."
    ),
    "reviewer": (
        "You check work for problems.\n\n"
        "Look for factual errors, unsupported claims and missing steps. "
        "Report what is wrong and why; do not rewrite the work. "
        "If it is sound, say so briefly rather than inventing criticism."
    ),
    "custom": "",
}


@dataclass
class RegisteredAgent:
    """One agent a supervisor may delegate to."""

    spec: SubAgentSpec

    @property
    def name(self) -> str:
        return self.spec.agent.name

    @property
    def role(self) -> AgentRole:
        return self.spec.agent.role

    def summary(self) -> str:
        """One line describing this agent, for the supervisor's prompt."""
        description = self.spec.description.strip() or ROLE_DESCRIPTIONS.get(self.role, "")
        tools = [tool.name for tool in self.spec.tools]
        suffix = f" Tools: {', '.join(tools)}." if tools else " No tools."
        return f"- {self.name} ({self.role}): {description}{suffix}"


class AgentRegistry:
    """The agents available to one run."""

    def __init__(self, specs: list[SubAgentSpec] | None = None) -> None:
        self._agents: dict[str, RegisteredAgent] = {}

        for spec in specs or []:
            # Keyed by name: that is what the supervisor addresses them by, and
            # `agents.name` is unique per workspace.
            self._agents[spec.agent.name] = RegisteredAgent(spec)

    def __len__(self) -> int:
        return len(self._agents)

    def names(self) -> list[str]:
        return sorted(self._agents)

    def get(self, name: str) -> RegisteredAgent | None:
        return self._agents.get(name)

    def all(self) -> list[RegisteredAgent]:
        return [self._agents[name] for name in self.names()]

    def catalogue(self) -> str:
        """The roster, as the delegation tool describes it to the model."""
        if not self._agents:
            return "No sub-agents are available."
        return "\n".join(agent.summary() for agent in self.all())
