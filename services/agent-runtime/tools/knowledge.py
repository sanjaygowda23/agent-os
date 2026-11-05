"""Knowledge and memory tools (roadmap Section 3, Phase 4).

Phase 4 names a "Knowledge-search tool" explicitly; `knowledge_search` is it.
`memory_save` is what makes "long-term memory" usable by an agent rather than
only by the runtime - without it the agent can read memories injected into its
context but never record one.

Both are read-mostly and safe by Section 7's split: searching reads, and
`memory_save` writes only into the workspace's own memory table.
"""

from __future__ import annotations

from typing import Any

from config import get_settings
from memory.embeddings import EmbeddingError, build_embedding_provider
from memory.store import RetrievalClient, RetrievalError
from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError

MAX_MEMORY_CHARS = 2_000


class KnowledgeSearchTool(AgentTool):
    name = "knowledge_search"
    description = (
        "Search the workspace knowledge base - the documents uploaded to it - "
        "and return the most relevant passages. Use this before answering "
        "questions about the user's own material."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "query": {
                "type": "string",
                "description": "What to look for, phrased as a question or topic.",
            },
            "limit": {
                "type": "integer",
                "description": "Maximum passages to return. Defaults to 5.",
            },
        },
        "required": ["query"],
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 30_000

    def __init__(self, embeddings=None, retrieval: RetrievalClient | None = None) -> None:
        self._embeddings = embeddings
        self._retrieval = retrieval

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        query = (input.get("query") or "").strip()
        if not query:
            raise ToolError("`query` is required.")

        settings = get_settings()
        limit = input.get("limit") or settings.knowledge_top_k
        if not isinstance(limit, int) or limit < 1:
            raise ToolError("`limit` must be a positive integer.")
        limit = min(limit, 20)

        embeddings = self._embeddings or build_embedding_provider(settings)
        retrieval = self._retrieval or RetrievalClient(settings)

        try:
            vector = await embeddings.embed_one(query)
        except EmbeddingError as error:
            raise ToolError(f"Could not embed the query: {error}") from error

        try:
            hits = await retrieval.search_knowledge(
                workspace_id=context.workspace_id, embedding=vector, limit=limit
            )
        except RetrievalError as error:
            raise ToolError(str(error)) from error

        return {
            "query": query,
            "count": len(hits),
            "results": [
                {
                    "documentTitle": hit.document_title,
                    "documentId": hit.document_id,
                    "passage": hit.content,
                    "similarity": round(hit.similarity, 4),
                }
                for hit in hits
            ],
            # Said plainly so the model reports "nothing in the knowledge base"
            # rather than inventing an answer.
            "note": (
                "No matching passages were found in the knowledge base."
                if not hits
                else None
            ),
        }


class MemorySaveTool(AgentTool):
    name = "memory_save"
    description = (
        "Remember a durable fact for future conversations - a preference, a "
        "decision, or a detail worth recalling later. Do not use it for "
        "information that is only relevant to the current task."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "content": {
                "type": "string",
                "description": "The fact to remember, written as a standalone statement.",
            },
            "importance": {
                "type": "number",
                "description": "0 to 1. Higher means recall it more readily. Defaults to 0.5.",
            },
        },
        "required": ["content"],
    }
    # Section 7: this writes, even though what it writes is only a memory row.
    default_permissions = ToolPermissions(mode="write")
    default_timeout_ms = 20_000

    def __init__(self, embeddings=None, retrieval: RetrievalClient | None = None) -> None:
        self._embeddings = embeddings
        self._retrieval = retrieval

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        content = (input.get("content") or "").strip()
        if not content:
            raise ToolError("`content` is required.")
        if len(content) > MAX_MEMORY_CHARS:
            raise ToolError(f"A memory must be under {MAX_MEMORY_CHARS} characters.")

        importance = input.get("importance", 0.5)
        if not isinstance(importance, (int, float)) or not 0 <= importance <= 1:
            raise ToolError("`importance` must be a number between 0 and 1.")

        settings = get_settings()
        embeddings = self._embeddings or build_embedding_provider(settings)
        retrieval = self._retrieval or RetrievalClient(settings)

        try:
            vector = await embeddings.embed_one(content)
        except EmbeddingError as error:
            raise ToolError(f"Could not embed the memory: {error}") from error

        try:
            memory_id = await retrieval.save_memory(
                workspace_id=context.workspace_id,
                agent_id=context.agent_id,
                content=content,
                embedding=vector,
                kind="semantic",
                importance=float(importance),
                # The top-level run: inside a delegated sub-agent `run_id` is
                # composite, which is not a row in `runs`, and the control
                # plane rejects it as a non-UUID.
                source_run_id=context.storage_run_id,
            )
        except RetrievalError as error:
            raise ToolError(str(error)) from error

        return {"memoryId": memory_id, "saved": content}
