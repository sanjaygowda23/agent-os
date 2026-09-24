"""Retrieval client.

The runtime holds no database connection (docs/decisions/0005), and Step 4
does not change that: it embeds the query locally, then sends the **vector**
to the control plane, which runs the pgvector similarity query and scopes it
to the workspace.

That ordering matters. Sending the query text instead would mean the API had
to embed it, which would put a second embedding implementation on the Node
side - or force a runtime -> API -> runtime round trip. Sending the vector
keeps one embedding implementation and one database writer.

See docs/decisions/0010-retrieval-callback.md.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

import httpx

from config import Settings, get_settings

logger = logging.getLogger(__name__)


class RetrievalError(RuntimeError):
    """The control plane could not be reached, or refused the request."""


@dataclass
class KnowledgeHit:
    chunk_id: str
    document_id: str
    document_title: str
    ordinal: int
    content: str
    similarity: float


@dataclass
class MemoryHit:
    memory_id: str
    kind: str
    content: str
    similarity: float
    created_at: str | None = None


class RetrievalClient:
    def __init__(self, settings: Settings | None = None, client: httpx.AsyncClient | None = None):
        self._settings = settings or get_settings()
        self._client = client

    def _headers(self) -> dict[str, str]:
        return {
            "Content-Type": "application/json",
            # The internal endpoints carry no user session; this shared secret
            # is what authorises them.
            "X-Internal-Token": self._settings.internal_api_token,
        }

    async def _post(self, path: str, payload: dict) -> dict:
        client = self._client or httpx.AsyncClient(timeout=30.0)
        owns_client = self._client is None

        try:
            response = await client.post(
                f"{self._settings.api_internal_url}{path}",
                headers=self._headers(),
                json=payload,
            )
        except httpx.HTTPError as error:
            raise RetrievalError(f"Retrieval request failed: {error}") from error
        finally:
            if owns_client:
                await client.aclose()

        if response.status_code == 401:
            raise RetrievalError(
                "Retrieval rejected: INTERNAL_API_TOKEN does not match the control plane."
            )
        if response.status_code >= 400:
            raise RetrievalError(f"Retrieval failed ({response.status_code}): {response.text[:200]}")

        return response.json()

    async def search_knowledge(
        self,
        *,
        workspace_id: str,
        embedding: list[float],
        limit: int,
        document_id: str | None = None,
    ) -> list[KnowledgeHit]:
        """Nearest chunks in this workspace's uploaded documents."""
        payload = await self._post(
            "/internal/search/chunks",
            {
                "workspaceId": workspace_id,
                "embedding": embedding,
                "limit": limit,
                "documentId": document_id,
            },
        )

        return [
            KnowledgeHit(
                chunk_id=row["chunkId"],
                document_id=row["documentId"],
                document_title=row["documentTitle"],
                ordinal=row["ordinal"],
                content=row["content"],
                similarity=row["similarity"],
            )
            for row in payload.get("results", [])
        ]

    async def search_memories(
        self,
        *,
        workspace_id: str,
        embedding: list[float],
        limit: int,
        agent_id: str | None = None,
        kind: str | None = None,
    ) -> list[MemoryHit]:
        """Nearest long-term or episodic memories."""
        payload = await self._post(
            "/internal/search/memories",
            {
                "workspaceId": workspace_id,
                "embedding": embedding,
                "limit": limit,
                "agentId": agent_id,
                "kind": kind,
            },
        )

        return [
            MemoryHit(
                memory_id=row["memoryId"],
                kind=row["kind"],
                content=row["content"],
                similarity=row["similarity"],
                created_at=row.get("createdAt"),
            )
            for row in payload.get("results", [])
        ]

    async def save_memory(
        self,
        *,
        workspace_id: str,
        agent_id: str | None,
        content: str,
        embedding: list[float],
        kind: str = "semantic",
        importance: float = 0.5,
        source_run_id: str | None = None,
    ) -> str:
        """Persist a long-term memory. The API remains the only writer."""
        payload = await self._post(
            "/internal/memories",
            {
                "workspaceId": workspace_id,
                "agentId": agent_id,
                "content": content,
                "embedding": embedding,
                "kind": kind,
                "importance": importance,
                "sourceRunId": source_run_id,
            },
        )

        return payload["memoryId"]
