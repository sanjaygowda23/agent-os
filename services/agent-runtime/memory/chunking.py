"""Chunking (roadmap Section 3, Phase 4: "Chunking and embeddings").

Splits on structure before size: paragraphs, then sentences, then - only when
a single sentence is still too long - characters. A chunk that ends mid-clause
embeds poorly and reads badly when it is shown as a citation, so boundaries
are chosen to be the most meaningful ones available.

Consecutive chunks overlap, so a fact spanning a boundary is retrievable from
either side.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

# Roughly 4 characters per token, matching the estimate used elsewhere in the
# runtime. 1500 characters is ~375 tokens: large enough to carry context,
# small enough that several fit in a prompt.
DEFAULT_CHUNK_CHARS = 1500
DEFAULT_OVERLAP_CHARS = 200
MIN_CHUNK_CHARS = 50

_PARAGRAPH = re.compile(r"\n\s*\n")
# Split after ., ! or ? when followed by whitespace and a capital or quote.
_SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[\"'(\[]?[A-Z0-9])")


@dataclass
class Chunk:
    ordinal: int
    content: str
    token_estimate: int


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def _split_long(piece: str, limit: int) -> list[str]:
    """Break a piece that is too large to fit, sentence-first."""
    if len(piece) <= limit:
        return [piece]

    parts: list[str] = []
    buffer = ""

    for sentence in _SENTENCE.split(piece):
        if not sentence.strip():
            continue

        if len(buffer) + len(sentence) + 1 <= limit:
            buffer = f"{buffer} {sentence}".strip()
            continue

        if buffer:
            parts.append(buffer)
            buffer = ""

        # A single sentence longer than the limit: hard-wrap it. Rare, but it
        # happens with minified text or tables.
        if len(sentence) > limit:
            for start in range(0, len(sentence), limit):
                parts.append(sentence[start : start + limit])
        else:
            buffer = sentence

    if buffer:
        parts.append(buffer)

    return parts


def chunk_text(
    text: str,
    *,
    chunk_chars: int = DEFAULT_CHUNK_CHARS,
    overlap_chars: int = DEFAULT_OVERLAP_CHARS,
) -> list[Chunk]:
    """Split cleaned text into overlapping chunks."""
    if chunk_chars < MIN_CHUNK_CHARS:
        raise ValueError(f"chunk_chars must be at least {MIN_CHUNK_CHARS}.")
    if overlap_chars >= chunk_chars:
        # Otherwise each chunk would start inside the previous one's overlap
        # and the loop would never advance.
        raise ValueError("overlap_chars must be smaller than chunk_chars.")

    cleaned = text.strip()
    if not cleaned:
        return []

    # Pack paragraphs up to the limit, splitting any that are too big.
    pieces: list[str] = []
    for paragraph in _PARAGRAPH.split(cleaned):
        stripped = paragraph.strip()
        if stripped:
            pieces.extend(_split_long(stripped, chunk_chars))

    packed: list[str] = []
    buffer = ""

    for piece in pieces:
        candidate = f"{buffer}\n\n{piece}" if buffer else piece

        if len(candidate) <= chunk_chars:
            buffer = candidate
            continue

        if buffer:
            packed.append(buffer)

        buffer = piece

    if buffer:
        packed.append(buffer)

    # Prepend the tail of the previous chunk so a fact split across a boundary
    # is still retrievable.
    chunks: list[Chunk] = []
    for index, content in enumerate(packed):
        if index > 0 and overlap_chars > 0:
            tail = packed[index - 1][-overlap_chars:].lstrip()
            if tail:
                content = f"{tail}\n\n{content}"

        chunks.append(
            Chunk(ordinal=index, content=content, token_estimate=estimate_tokens(content))
        )

    return chunks
