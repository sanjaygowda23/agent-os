"""Context assembly - the "build context" step of the Section 5 loop.

Section 1: "memory provides context". Since Step 4 that is literal - before
the first LLM call, the user's message is embedded once and used to retrieve
relevant long-term and episodic memories, which are injected as a system
message.

Uploaded documents are *not* injected here. They are reached through the
`knowledge_search` tool instead, so the model decides when a lookup is worth
doing and the retrieval shows up on the run timeline as a tool call rather
than invisibly inflating every prompt.
"""

from __future__ import annotations

import logging

from config import Settings, get_settings
from memory.embeddings import EmbeddingError, EmbeddingProvider
from memory.store import MemoryHit, RetrievalClient, RetrievalError
from planner.prompt import build_system_prompt
from schemas import AgentConfig, Message, ToolDefinition

logger = logging.getLogger(__name__)

# Below this, a "match" is noise that would mislead more than it helps.
MIN_MEMORY_SIMILARITY = 0.35


def build_context(
    *,
    agent: AgentConfig,
    history: list[Message],
    user_message: str,
    tools: list[ToolDefinition],
    memories: list[MemoryHit] | None = None,
) -> list[Message]:
    """The message list for the first LLM call of a run.

    Subsequent calls in the same run append to this list - the loop appends the
    assistant turn and each tool result, then calls the model again.
    """
    messages: list[Message] = [
        Message(role="system", content=build_system_prompt(agent, tools)),
    ]

    if memories:
        messages.append(Message(role="system", content=format_memories(memories)))

    # Any system message already in the history was assembled by an earlier
    # run; dropping it avoids stacking stale instructions.
    messages.extend(message for message in history if message.role != "system")

    messages.append(Message(role="user", content=user_message))

    return messages


def format_memories(memories: list[MemoryHit]) -> str:
    """Render retrieved memories as a system message.

    Labelled by kind and marked as possibly stale, so the model treats them as
    recollection rather than instruction.
    """
    lines = [
        "Relevant memories from earlier work. They may be out of date - prefer "
        "what the user says now, and do not repeat them back unless they are "
        "useful.",
        "",
    ]

    for memory in memories:
        label = "Previously" if memory.kind == "episodic" else "Remembered"
        lines.append(f"- [{label}] {memory.content}")

    return "\n".join(lines)


async def retrieve_memories(
    *,
    workspace_id: str,
    agent_id: str,
    query: str,
    embeddings: EmbeddingProvider,
    retrieval: RetrievalClient,
    settings: Settings | None = None,
) -> list[MemoryHit]:
    """Fetch memories relevant to this message.

    Never raises: memory is an enhancement, and a run must not fail because an
    embedding server or the control plane is briefly unavailable. A failure is
    logged and the run proceeds with no memories.
    """
    settings = settings or get_settings()

    try:
        vector = await embeddings.embed_one(query)
    except EmbeddingError as error:
        logger.warning("Memory retrieval skipped, embedding failed: %s", error)
        return []

    try:
        hits = await retrieval.search_memories(
            workspace_id=workspace_id,
            embedding=vector,
            limit=settings.memory_top_k,
            agent_id=agent_id,
        )
    except RetrievalError as error:
        logger.warning("Memory retrieval skipped: %s", error)
        return []

    return [hit for hit in hits if hit.similarity >= MIN_MEMORY_SIMILARITY]
