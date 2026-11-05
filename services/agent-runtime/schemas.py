"""Wire types between apps/api and the runtime.

The event names here are exactly the run_events.type values in
infrastructure/migrations/0002_agents_runs.sql and the RunEventType union in
packages/types - one vocabulary end to end, which is what makes the Section 12
live timeline possible.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

MessageRole = Literal["system", "user", "assistant", "tool"]

AgentRole = Literal["supervisor", "researcher", "coder", "analyst", "reviewer", "custom"]

RunEventType = Literal[
    "run_started",
    "planning",
    "message_delta",
    "message_completed",
    "tool_call",
    "tool_result",
    "approval_requested",
    "approval_resolved",
    "usage",
    "delegation_started",
    "delegation_completed",
    "run_completed",
    "run_failed",
    "run_cancelled",
]


class ToolCall(BaseModel):
    """A tool invocation requested by the model."""

    id: str
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    # Opaque per-gateway data that must be handed back verbatim on the next
    # turn. Google's OpenAI-compatible endpoint attaches a `thought_signature`
    # here and rejects the follow-up request without it; nothing in the
    # runtime reads the contents.
    extra_content: dict[str, Any] | None = None


class Message(BaseModel):
    role: MessageRole
    content: str = ""
    tool_calls: list[ToolCall] | None = None
    tool_call_id: str | None = None
    name: str | None = None


class ToolPermissions(BaseModel):
    """Section 7: read vs. destructive/write, and approval gating."""

    mode: Literal["read", "write"] = "read"
    requires_approval: bool = False


class RetryPolicy(BaseModel):
    max_attempts: int = Field(default=1, ge=1, le=5)
    backoff_ms: int = Field(default=500, ge=0, le=30_000)


class ToolDefinition(BaseModel):
    """The Section 4 abstraction, as handed to the runtime for one run.

    Native tools, MCP tools and future plugins all arrive in this shape.
    """

    name: str
    description: str = ""
    input_schema: dict[str, Any] = Field(default_factory=dict)
    permissions: ToolPermissions = Field(default_factory=ToolPermissions)
    timeout_ms: int = Field(default=30_000, ge=1_000, le=300_000)
    retry_policy: RetryPolicy = Field(default_factory=RetryPolicy)


class AgentConfig(BaseModel):
    """Section 6: each agent has its own system prompt, tools and context."""

    id: str
    name: str
    system_prompt: str = ""
    model: str
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    max_tokens: int | None = None
    max_iterations: int = Field(default=10, ge=1, le=50)
    role: AgentRole = "custom"
    can_delegate: bool = False
    max_delegation_depth: int = Field(default=2, ge=1, le=5)


class SubAgentSpec(BaseModel):
    """An agent a supervisor may delegate to.

    Section 6: "Each agent can have its own system prompt, tools, context and
    execution." So a sub-agent carries its own full config and its own tool
    policy - it is not a role label on the supervisor's own execution.
    """

    agent: AgentConfig
    description: str = ""
    tools: list["ToolDefinition"] = Field(default_factory=list)


class McpServerSpec(BaseModel):
    """One configured MCP server, from the workspace's `integrations`.

    Sent with the run rather than held by the runtime: servers are per
    workspace, and the API is the only thing that knows which workspace a run
    belongs to.
    """

    slug: str
    name: str = ""
    transport: Literal["stdio", "sse", "http"]
    config: dict[str, Any] = Field(default_factory=dict)


class RunRequest(BaseModel):
    run_id: str
    # Carried so tools can be scoped to the tenant (Section 10). The runtime
    # holds no database connection and never uses it to query.
    workspace_id: str
    agent: AgentConfig
    # Prior turns of the conversation, oldest first. The system prompt is added
    # by the planner; do not include it here.
    history: list[Message] = Field(default_factory=list)
    message: str
    tools: list[ToolDefinition] = Field(default_factory=list)
    # Discovered at run time (Section 3 Phase 3: dynamic tool discovery).
    mcp_servers: list[McpServerSpec] = Field(default_factory=list)
    # Agents this run may delegate to (Section 6).
    sub_agents: list[SubAgentSpec] = Field(default_factory=list)
    # 0 for a top-level run; a delegated run is its parent's depth + 1.
    depth: int = Field(default=0, ge=0, le=5)
    # The top-level run this belongs to. A sub-agent's own `run_id` is
    # composite ("<parent>:<agent>:<iteration>:<task>") so the runtime can tell
    # nested executions apart, but it is not a row in `runs` - so anything
    # the control plane has to store against a run uses this instead.
    root_run_id: str = ""

    @property
    def root(self) -> str:
        return self.root_run_id or self.run_id


class StreamEvent(BaseModel):
    """One SSE frame. `seq` is monotonic per run and becomes run_events.seq."""

    seq: int
    type: RunEventType
    data: dict[str, Any] = Field(default_factory=dict)


class Usage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0

    def add(self, prompt: int, completion: int, cost: float) -> None:
        """Accumulate one LLM call.

        Cost is kept at full precision; rounding each call and then summing
        drifts, because a single call often costs far less than $0.000001.
        It is rounded once on the way into runs.estimated_cost_usd.
        """
        self.prompt_tokens += prompt
        self.completion_tokens += completion
        self.total_tokens += prompt + completion
        self.estimated_cost_usd += cost


# ---------------------------------------------------------------------------
# Memory / RAG ingestion (Section 3, Phase 4)
# ---------------------------------------------------------------------------


class IngestRequest(BaseModel):
    """One uploaded file, base64-encoded.

    Base64 rather than multipart because this is a service-to-service call
    from apps/api, which has already received and validated the upload.
    """

    filename: str
    mime_type: str = ""
    content_base64: str
    chunk_chars: int = Field(default=1500, ge=200, le=8000)
    overlap_chars: int = Field(default=200, ge=0, le=2000)


class EmbedRequest(BaseModel):
    texts: list[str] = Field(default_factory=list, max_length=256)


class McpDiscoverRequest(BaseModel):
    """Ask the runtime what a set of servers currently offers."""

    servers: list[McpServerSpec] = Field(default_factory=list)
    # The UI's "test connection" needs a live answer, not a cached one.
    use_cache: bool = True


class ToolExecuteRequest(BaseModel):
    """Run one tool directly, with no model involved.

    Backs a workflow's `tool` node (Section 3 Phase 8): the graph decided what
    to call and with what, so there is nothing for the loop to do.
    """

    workspace_id: str
    run_id: str
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
