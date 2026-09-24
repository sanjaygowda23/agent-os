"""Artifact generation (roadmap Section 3 Phase 7, Section 10: `artifacts`).

Section 11's demo ends with "PDF Generator -> Artifact", so these cover the
three formats the roadmap names and the sandbox boundary the files land in.
"""

from __future__ import annotations

import httpx
import pytest

from config import get_settings
from tools.artifacts import CreateArtifactTool, render_pdf, rows_to_csv
from tools.base import ToolContext, ToolError
from tools.registry import build_default_registry


@pytest.fixture(autouse=True)
def sandbox(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "tools_data_dir", str(tmp_path), raising=False)
    return tmp_path


@pytest.fixture
def registered(monkeypatch):
    """Capture what the tool sends to the control plane."""
    calls: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        calls.append(json.loads(request.content))
        return httpx.Response(201, json={"artifactId": "artifact-1"})

    class PatchedClient(httpx.AsyncClient):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr("tools.artifacts.httpx.AsyncClient", PatchedClient)
    return calls


def context() -> ToolContext:
    return ToolContext(
        run_id="00000000-0000-0000-0000-000000000001",
        workspace_id="ws-1",
        agent_id="a",
        iteration=1,
    )


# ===========================================================================
# Rendering
# ===========================================================================


def test_pdf_has_a_pdf_header():
    body = render_pdf("Report", "# Heading\n\nSome text.\n\n- one\n- two")

    assert body[:5] == b"%PDF-"
    assert len(body) > 500


def test_pdf_wraps_a_long_line():
    """fpdf2 leaves the cursor at the right margin; a long line must not raise."""
    long_line = "word " * 400
    assert render_pdf("Report", long_line)[:5] == b"%PDF-"


def test_pdf_survives_characters_outside_latin_1():
    """Core PDF fonts are Latin-1 only; a report must not die on an em dash."""
    assert render_pdf("Résumé — naïve", "Ünicode → fine")[:5] == b"%PDF-"


def test_csv_uses_the_union_of_keys():
    """A row missing a column must not drop that column from the header."""
    csv_text = rows_to_csv([{"name": "LangGraph", "stars": 1}, {"name": "CrewAI", "forks": 2}])

    assert csv_text.splitlines()[0] == "name,stars,forks"
    assert "LangGraph,1," in csv_text
    assert "CrewAI,,2" in csv_text


def test_csv_needs_rows():
    with pytest.raises(ToolError, match="at least one row"):
        rows_to_csv([])


# ===========================================================================
# The tool
# ===========================================================================


async def test_creates_a_markdown_report_and_registers_it(registered, sandbox):
    result = await CreateArtifactTool().execute(
        {"name": "Framework comparison", "format": "markdown", "content": "# Findings\n\nGood."},
        context(),
    )

    assert result["artifactId"] == "artifact-1"
    assert result["path"] == "artifacts/Framework comparison.md"
    assert (sandbox / "ws-1" / "artifacts" / "Framework comparison.md").exists()

    sent = registered[0]
    assert sent["kind"] == "report"
    assert sent["mimeType"] == "text/markdown"
    assert sent["byteSize"] > 0


async def test_creates_a_pdf(registered, sandbox):
    result = await CreateArtifactTool().execute(
        {"name": "Report", "format": "pdf", "content": "Body text.", "title": "Q3 Report"},
        context(),
    )

    written = sandbox / "ws-1" / "artifacts" / "Report.pdf"
    assert written.read_bytes()[:5] == b"%PDF-"
    assert registered[0]["mimeType"] == "application/pdf"
    assert result["format"] == "pdf"


async def test_creates_a_csv_from_rows(registered, sandbox):
    await CreateArtifactTool().execute(
        {
            "name": "Results",
            "format": "csv",
            "rows": [{"framework": "LangGraph", "stars": 100}],
        },
        context(),
    )

    written = (sandbox / "ws-1" / "artifacts" / "Results.csv").read_text()
    assert "framework,stars" in written
    assert "LangGraph,100" in written


async def test_a_name_cannot_escape_the_sandbox(registered):
    with pytest.raises(ToolError, match="may use letters"):
        await CreateArtifactTool().execute(
            {"name": "../../escape", "format": "text", "content": "x"}, context()
        )


async def test_an_unknown_format_is_refused(registered):
    with pytest.raises(ToolError, match="format"):
        await CreateArtifactTool().execute(
            {"name": "x", "format": "docx", "content": "x"}, context()
        )


async def test_empty_content_is_refused(registered):
    with pytest.raises(ToolError, match="required"):
        await CreateArtifactTool().execute({"name": "x", "format": "text"}, context())


async def test_a_registration_failure_keeps_the_file(monkeypatch, sandbox):
    """The work is done; losing the run over bookkeeping would be the wrong trade."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, text="control plane down")

    class PatchedClient(httpx.AsyncClient):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr("tools.artifacts.httpx.AsyncClient", PatchedClient)

    result = await CreateArtifactTool().execute(
        {"name": "Report", "format": "text", "content": "body"}, context()
    )

    assert result["artifactId"] is None
    assert (sandbox / "ws-1" / "artifacts" / "Report.txt").exists()
    assert "could not be registered" in result["note"]


def test_creating_an_artifact_is_a_write():
    """Section 7: it writes a file and creates a durable record."""
    assert CreateArtifactTool().default_permissions.mode == "write"


def test_the_tool_is_registered():
    assert "create_artifact" in build_default_registry().names()
