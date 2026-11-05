"""Embeddings (roadmap Section 3 Phase 4; Section 13: "local/free embedding model").

Behind an ABC for the same reason the LLM gateway is (Section 8): the model is
a deployment choice, not a code one. The default talks the OpenAI-compatible
`/embeddings` wire format, which Ollama, LM Studio, text-embeddings-inference
and the hosted providers all speak - so "local and free" and "hosted" differ
only by `EMBEDDING_BASE_URL`.

See docs/decisions/0011-embedding-provider.md.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import math
import struct
from abc import ABC, abstractmethod

import httpx

from config import Settings, get_settings

logger = logging.getLogger(__name__)

# Must match vector(N) in infrastructure/migrations/0008_embedding_dim_1024.sql.
EMBEDDING_DIM = 1024

# Providers reject oversized batches; chunking a large document can easily
# exceed them.
MAX_BATCH = 64

# A rate limit is usually seconds away from clearing - a free tier allows a
# few requests a minute, and one supervisor run embeds several queries at once.
# Failing immediately made agents answer "I cannot access that document". The
# waits stay under a tool's default 30s timeout, so a search slows down rather
# than being cut off.
RATE_LIMIT_DELAYS_S = (4.0, 8.0, 12.0)
MAX_RETRY_AFTER_S = 15.0

# Replaced in tests so they do not actually wait.
_sleep = asyncio.sleep


def _retry_delay(response: httpx.Response, attempt: int) -> float:
    """How long to wait before retry `attempt`: Retry-After if usable, else the schedule."""
    header = response.headers.get("retry-after", "")
    try:
        return min(max(float(header), 0.0), MAX_RETRY_AFTER_S)
    except ValueError:
        return RATE_LIMIT_DELAYS_S[attempt]


class EmbeddingError(RuntimeError):
    """Embedding failed in a way the caller cannot recover from."""


def _normalise(vector: list[float]) -> list[float]:
    """Scale to unit length so cosine distance is a plain dot product."""
    magnitude = math.sqrt(sum(value * value for value in vector))
    if magnitude == 0:
        return vector
    return [value / magnitude for value in vector]


class EmbeddingProvider(ABC):
    dimension: int = EMBEDDING_DIM

    @abstractmethod
    async def embed(self, texts: list[str]) -> list[list[float]]:
        """Embed each text, returning vectors in the same order."""

    async def embed_one(self, text: str) -> list[float]:
        vectors = await self.embed([text])
        return vectors[0]


class OpenAICompatibleEmbeddings(EmbeddingProvider):
    """Any server exposing POST /embeddings in the OpenAI format."""

    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        self._settings = settings
        self._client = client
        self.dimension = settings.embedding_dim

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        # Local servers usually need no key; hosted ones do.
        if self._settings.embedding_api_key:
            headers["Authorization"] = f"Bearer {self._settings.embedding_api_key}"
        return headers

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []

        client = self._client or httpx.AsyncClient(timeout=self._settings.embedding_timeout_s)
        owns_client = self._client is None
        vectors: list[list[float]] = []

        try:
            for start in range(0, len(texts), MAX_BATCH):
                batch = texts[start : start + MAX_BATCH]

                body: dict[str, object] = {"model": self._settings.embedding_model, "input": batch}
                if self._settings.embedding_request_dimensions:
                    body["dimensions"] = self.dimension

                for attempt in range(len(RATE_LIMIT_DELAYS_S) + 1):
                    try:
                        response = await client.post(
                            f"{self._settings.embedding_base_url}/embeddings",
                            headers=self._headers(),
                            json=body,
                        )
                    except httpx.HTTPError as error:
                        raise EmbeddingError(f"Embedding request failed: {error}") from error

                    if response.status_code != 429 or attempt == len(RATE_LIMIT_DELAYS_S):
                        break

                    delay = _retry_delay(response, attempt)
                    logger.info("Embedding rate-limited; retrying in %.1fs", delay)
                    await _sleep(delay)

                if response.status_code >= 400:
                    body = response.text[:300]
                    raise EmbeddingError(
                        f"Embedding request failed ({response.status_code}): {body}"
                    )

                payload = response.json()
                # Providers are not required to preserve order, but they do
                # return an index; sorting by it is cheap insurance.
                entries = sorted(payload.get("data", []), key=lambda item: item.get("index", 0))

                if len(entries) != len(batch):
                    raise EmbeddingError(
                        f"Expected {len(batch)} embeddings, received {len(entries)}."
                    )

                for entry in entries:
                    vector = entry.get("embedding")
                    if not isinstance(vector, list):
                        raise EmbeddingError("Embedding response contained no vector.")
                    if len(vector) != self.dimension:
                        raise EmbeddingError(
                            f"Model returned {len(vector)}-dimensional vectors but the "
                            f"chunks.embedding column is vector({self.dimension}). "
                            "Set EMBEDDING_DIM and migrate, or use a matching model."
                        )
                    vectors.append(_normalise([float(value) for value in vector]))
        finally:
            if owns_client:
                await client.aclose()

        return vectors


class HashingEmbeddings(EmbeddingProvider):
    """Deterministic pseudo-embeddings. **Not semantic.**

    Exists so the ingestion pipeline, the pgvector queries and the tests can
    run with no model server at all. Similarity between unrelated texts is
    meaningless, so it is never selected implicitly - `EMBEDDING_PROVIDER` has
    to name it, and the runtime logs a warning when it does.
    """

    def __init__(self, dimension: int = EMBEDDING_DIM) -> None:
        self.dimension = dimension

    async def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._hash(text) for text in texts]

    def _hash(self, text: str) -> list[float]:
        vector = [0.0] * self.dimension

        # Hash each token into the vector so identical text always produces an
        # identical vector and shared words move texts closer together.
        for token in text.lower().split():
            digest = hashlib.sha256(token.encode("utf-8")).digest()
            for offset in range(0, 32, 8):
                (value,) = struct.unpack("<Q", digest[offset : offset + 8])
                index = value % self.dimension
                vector[index] += 1.0

        return _normalise(vector)


def build_embedding_provider(settings: Settings | None = None) -> EmbeddingProvider:
    settings = settings or get_settings()
    name = settings.embedding_provider.lower()

    if name == "hashing":
        logger.warning(
            "Using HashingEmbeddings: retrieval will not be semantic. "
            "Set EMBEDDING_PROVIDER=openai_compatible for real results."
        )
        return HashingEmbeddings(settings.embedding_dim)

    if name in ("openai_compatible", "openai"):
        return OpenAICompatibleEmbeddings(settings)

    raise EmbeddingError(f"Unknown embedding provider: {settings.embedding_provider}")
