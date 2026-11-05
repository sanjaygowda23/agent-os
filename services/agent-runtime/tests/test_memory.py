"""Extraction, cleaning, chunking and embeddings (roadmap Section 3, Phase 4)."""

from __future__ import annotations

import csv
import io
import json

import httpx
import pytest

from config import Settings
from memory.chunking import chunk_text, estimate_tokens
from memory.embeddings import (
    EMBEDDING_DIM,
    EmbeddingError,
    HashingEmbeddings,
    OpenAICompatibleEmbeddings,
    build_embedding_provider,
)
from memory.extraction import (
    ExtractionError,
    clean_text,
    detect_type,
    extract,
)


# ===========================================================================
# Type detection
# ===========================================================================


@pytest.mark.parametrize(
    ("filename", "expected"),
    [
        ("report.pdf", "pdf"),
        ("notes.DOCX", "docx"),
        ("readme.md", "markdown"),
        ("data.csv", "csv"),
        ("plain.txt", "txt"),
    ],
)
def test_detect_type_from_extension(filename, expected):
    assert detect_type(filename) == expected


def test_extension_beats_a_wrong_mime_type():
    """Browsers routinely send .md as application/octet-stream."""
    assert detect_type("notes.md", "application/octet-stream") == "markdown"


def test_mime_type_used_when_the_extension_is_unknown():
    assert detect_type("upload", "application/pdf") == "pdf"


def test_unsupported_type_is_rejected():
    with pytest.raises(ExtractionError, match="Unsupported"):
        detect_type("archive.zip", "application/zip")


# ===========================================================================
# Cleaning
# ===========================================================================


def test_hyphenated_line_breaks_are_rejoined():
    """A PDF splitting "international" must not become "inter- national"."""
    assert "international" in clean_text("some inter-\nnational treaty")


def test_hard_wrapping_is_unwrapped_but_paragraphs_survive():
    cleaned = clean_text("line one\nline two\n\nsecond paragraph")

    assert "line one line two" in cleaned
    assert "\n\n" in cleaned


def test_control_characters_are_stripped():
    assert "\x00" not in clean_text("bad\x00text")


def test_excess_blank_lines_collapse():
    assert clean_text("a\n\n\n\n\nb") == "a\n\nb"


# ===========================================================================
# Extraction per format
# ===========================================================================


def test_extract_txt():
    document = extract(b"Hello world.\n\nSecond paragraph.", "notes.txt")

    assert document.source_type == "txt"
    assert "Second paragraph." in document.text


def test_extract_markdown_keeps_structure():
    """Headings and lists carry meaning; stripping them loses more than it gains."""
    document = extract(b"# Title\n\n- one\n- two\n", "readme.md")

    assert document.source_type == "markdown"
    assert "# Title" in document.text


def test_extract_csv_labels_every_value():
    """A bare row of numbers embeds identically to every other row."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["name", "role"])
    writer.writerow(["ada", "engineer"])

    document = extract(buffer.getvalue().encode(), "team.csv")

    assert document.source_type == "csv"
    assert "name: ada" in document.text
    assert "role: engineer" in document.text
    assert document.metadata["columns"] == ["name", "role"]


def test_extract_csv_without_data_rows_is_rejected():
    with pytest.raises(ExtractionError, match="no data rows"):
        extract(b"a,b,c\n", "empty.csv")


def test_extract_handles_non_utf8_text():
    # cp1252 smart quote.
    document = extract("caf\xe9".encode("cp1252"), "note.txt")
    assert document.text


def test_empty_file_is_rejected():
    with pytest.raises(ExtractionError, match="empty"):
        extract(b"", "notes.txt")


def test_corrupt_pdf_is_rejected_cleanly():
    with pytest.raises(ExtractionError):
        extract(b"%PDF-1.4 this is not really a pdf", "broken.pdf")


def test_extract_real_pdf():
    """Round-trips a generated PDF through pypdf."""
    pypdf = pytest.importorskip("pypdf")
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buffer = io.BytesIO()
    writer.write(buffer)

    # A blank page has no text layer, which is the scanned-PDF case.
    with pytest.raises(ExtractionError, match="OCR"):
        extract(buffer.getvalue(), "blank.pdf")


def test_extract_real_docx():
    docx = pytest.importorskip("docx")

    document = docx.Document()
    document.add_paragraph("First paragraph.")
    table = document.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text = "key"
    table.rows[0].cells[1].text = "value"

    buffer = io.BytesIO()
    document.save(buffer)

    extracted = extract(buffer.getvalue(), "doc.docx")

    assert "First paragraph." in extracted.text
    # Tables carry real content and are rendered as pipe rows.
    assert "key | value" in extracted.text


# ===========================================================================
# Chunking
# ===========================================================================


def test_short_text_is_one_chunk():
    chunks = chunk_text("A short document.")

    assert len(chunks) == 1
    assert chunks[0].ordinal == 0


def test_empty_text_produces_no_chunks():
    assert chunk_text("   ") == []


def test_long_text_splits_and_is_ordered():
    text = "\n\n".join(f"Paragraph {i}. " + ("word " * 60) for i in range(20))
    chunks = chunk_text(text, chunk_chars=600, overlap_chars=50)

    assert len(chunks) > 1
    assert [chunk.ordinal for chunk in chunks] == list(range(len(chunks)))


def test_chunks_overlap_so_boundary_facts_survive():
    text = "\n\n".join(f"Sentence number {i} here." for i in range(40))
    chunks = chunk_text(text, chunk_chars=300, overlap_chars=80)

    # The tail of chunk 0 reappears at the head of chunk 1.
    tail = chunks[0].content[-40:].strip()
    assert tail and tail in chunks[1].content


def test_a_single_oversized_sentence_is_hard_wrapped():
    """Minified text and tables produce sentences longer than any limit."""
    chunks = chunk_text("x" * 5000, chunk_chars=500, overlap_chars=0)

    assert len(chunks) > 1
    assert all(len(chunk.content) <= 500 for chunk in chunks)


def test_overlap_must_be_smaller_than_the_chunk():
    """Otherwise each chunk starts inside the previous overlap and never advances."""
    with pytest.raises(ValueError, match="smaller"):
        chunk_text("text", chunk_chars=200, overlap_chars=200)


def test_token_estimate_is_populated():
    chunks = chunk_text("word " * 200)
    assert chunks[0].token_estimate == estimate_tokens(chunks[0].content)


# ===========================================================================
# Embeddings
# ===========================================================================


async def test_hashing_embeddings_are_deterministic_and_normalised():
    provider = HashingEmbeddings()
    first, second = await provider.embed(["hello world", "hello world"])

    assert first == second
    assert len(first) == EMBEDDING_DIM
    assert sum(value * value for value in first) == pytest.approx(1.0, abs=1e-6)


async def test_hashing_embeddings_reflect_shared_words():
    provider = HashingEmbeddings()
    base, shared, unrelated = await provider.embed(
        ["python programming language", "python programming tutorial", "weather forecast rain"]
    )

    def dot(a, b):
        return sum(x * y for x, y in zip(a, b))

    assert dot(base, shared) > dot(base, unrelated)


def settings_for(**overrides) -> Settings:
    defaults = dict(
        embedding_provider="openai_compatible",
        embedding_base_url="https://example.test/v1",
        embedding_model="test-model",
        embedding_dim=4,
    )
    defaults.update(overrides)
    return Settings(**defaults)


async def test_openai_compatible_provider_parses_and_normalises():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": [
                    {"index": 0, "embedding": [3.0, 4.0, 0.0, 0.0]},
                    {"index": 1, "embedding": [0.0, 0.0, 1.0, 0.0]},
                ]
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    provider = OpenAICompatibleEmbeddings(settings_for(), client=client)

    vectors = await provider.embed(["a", "b"])

    # [3,4,0,0] normalises to [0.6, 0.8, 0, 0].
    assert vectors[0] == pytest.approx([0.6, 0.8, 0.0, 0.0])
    assert len(vectors) == 2


async def test_out_of_order_responses_are_reordered():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": [
                    {"index": 1, "embedding": [0.0, 1.0, 0.0, 0.0]},
                    {"index": 0, "embedding": [1.0, 0.0, 0.0, 0.0]},
                ]
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    vectors = await OpenAICompatibleEmbeddings(settings_for(), client=client).embed(["a", "b"])

    assert vectors[0] == pytest.approx([1.0, 0.0, 0.0, 0.0])


async def test_dimension_mismatch_is_a_clear_error():
    """A 1536-dim model against a vector(1024) column must fail loudly."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0, 2.0]}]})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    provider = OpenAICompatibleEmbeddings(settings_for(embedding_dim=1024), client=client)

    with pytest.raises(EmbeddingError, match="1024"):
        await provider.embed(["a"])


@pytest.mark.parametrize("request_dimensions", [True, False])
async def test_dimensions_are_sent_only_when_asked(request_dimensions: bool):
    """OpenAI needs `dimensions` to fit vector(N); Ollama and Voyage reject it."""
    sent: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0, 0.0, 0.0, 0.0]}]})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    settings = settings_for(embedding_request_dimensions=request_dimensions)
    await OpenAICompatibleEmbeddings(settings, client=client).embed(["a"])

    assert sent[0].get("dimensions") == (4 if request_dimensions else None)


async def test_http_failure_becomes_an_embedding_error():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="model not loaded")

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))

    with pytest.raises(EmbeddingError, match="500"):
        await OpenAICompatibleEmbeddings(settings_for(), client=client).embed(["a"])


def _no_wait(monkeypatch) -> list[float]:
    import memory.embeddings as module

    waits: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr(module, "_sleep", fake_sleep)
    return waits


async def test_rate_limit_is_retried_then_succeeds(monkeypatch):
    waits = _no_wait(monkeypatch)
    responses = iter(
        [
            httpx.Response(429, text="slow down"),
            httpx.Response(429, text="slow down", headers={"retry-after": "2"}),
            httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0, 0.0, 0.0, 0.0]}]}),
        ]
    )

    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda request: next(responses)))
    vectors = await OpenAICompatibleEmbeddings(settings_for(), client=client).embed(["a"])

    assert vectors[0] == pytest.approx([1.0, 0.0, 0.0, 0.0])
    # The schedule first, then the provider's own Retry-After.
    assert waits == [4.0, 2.0]


async def test_persistent_rate_limit_still_fails(monkeypatch):
    waits = _no_wait(monkeypatch)
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(429, text="quota exceeded")

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))

    with pytest.raises(EmbeddingError, match="429"):
        await OpenAICompatibleEmbeddings(settings_for(), client=client).embed(["a"])

    assert calls == 4
    # Bounded, and under a tool's default 30s timeout.
    assert sum(waits) < 30


async def test_empty_input_makes_no_request():
    assert await OpenAICompatibleEmbeddings(settings_for()).embed([]) == []


def test_provider_selection():
    assert isinstance(build_embedding_provider(settings_for(embedding_provider="hashing")),
                      HashingEmbeddings)
    assert isinstance(build_embedding_provider(settings_for()), OpenAICompatibleEmbeddings)

    with pytest.raises(EmbeddingError, match="Unknown"):
        build_embedding_provider(settings_for(embedding_provider="magic"))
