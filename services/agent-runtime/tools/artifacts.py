"""Artifact generation (roadmap Section 3 Phase 7: "Artifacts such as reports,
CSVs and PDFs"; Section 10: `artifacts`).

An artifact is a file a run produced that outlives it — the thing the Section
11 demo ends with ("PDF Generator -> Artifact"). Three formats cover what the
roadmap names: a Markdown/text report, a CSV, and a PDF.

The file is written through tools/storage.py - the workspace directory, or
an S3-compatible bucket, whichever is configured - then registered with the
control plane so it appears in the UI and survives the conversation. The
runtime holds no database (ADR 0005), so registration goes through the
internal endpoints like every other write.

`storage_path` in that registration is the workspace-relative key, which
means the same value addresses the file on either backend and the API can
read it back without knowing which one wrote it.
"""

from __future__ import annotations

import csv
import io
import logging
import re
import time
from typing import Any

import httpx

from config import get_settings
from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError
from tools.sandbox import SandboxError
from tools.storage import get_storage, normalise_key

logger = logging.getLogger(__name__)

ARTIFACT_DIR = "artifacts"
MAX_CONTENT_CHARS = 200_000

FORMATS = ("markdown", "text", "csv", "json", "pdf")

EXTENSIONS = {
    "markdown": ".md",
    "text": ".txt",
    "csv": ".csv",
    "json": ".json",
    "pdf": ".pdf",
}

MIME_TYPES = {
    "markdown": "text/markdown",
    "text": "text/plain",
    "csv": "text/csv",
    "json": "application/json",
    "pdf": "application/pdf",
}

# Artifact names reach a filesystem and a download header, so they are
# restricted rather than sanitised - a rejected name is clearer than a
# silently mangled one.
_SAFE_NAME = re.compile(r"^[\w][\w .\-()]{0,80}$")


def _slug(name: str) -> str:
    cleaned = name.strip()
    if not _SAFE_NAME.match(cleaned):
        raise ToolError(
            "`name` may use letters, numbers, spaces, dots, hyphens, underscores "
            "and parentheses only."
        )
    return cleaned


# The core PDF fonts are Latin-1 only, and models write typographic
# punctuation constantly: non-breaking hyphens in "full-stack", en dashes in
# "2020-2024", curly apostrophes. Encoding those with errors="replace" turned
# a finished report into "Sanjay?Gowda?B?R" and "full?stack". Mapping them to
# their ASCII equivalents keeps the text readable; the replace below stays as
# a last resort for anything genuinely unrepresentable.
_TRANSLITERATE = str.maketrans({
    # Every dash collapses to a single hyphen. An em dash must NOT become
    # "--": fpdf2's markdown reads that as an italics toggle and eats it.
    "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-",
    "―": "-", "−": "-",
    "‘": "'", "’": "'", "‚": ",", "‛": "'",
    "“": '"', "”": '"', "„": '"', "′": "'", "″": '"',
    "…": "...", "•": "-", "·": "-", "●": "-", "▪": "-",
    " ": " ", " ": " ", " ": " ", " ": " ", " ": " ",
    "​": "", "﻿": "",
    "×": "x", "÷": "/", "≈": "~", "≠": "!=",
    "≤": "<=", "≥": ">=", "→": "->", "←": "<-",
    "✓": "v", "✔": "v", "✗": "x", "✘": "x",
    "€": "EUR", "£": "GBP", "™": "(TM)", "®": "(R)",
    "©": "(C)", "′": "'",
})

# Three or more of the *same* character alone on a line is a horizontal rule.
# The backreference matters: without it this also matches a mixed run such
# as `-*_`, which is not a rule and is more likely to be real content.
_RULE = re.compile(r"^\s*([-*_])\1{2,}\s*$")

# `|---|:--:|` under a table header is layout, and prints as noise.
_TABLE_SEPARATOR = re.compile(r"^\s*\|[\s:\-|]+\|\s*$")


def render_pdf(title: str, body: str) -> bytes:
    """Render text to a PDF.

    Deliberately plain: a wrapped monospace document, not a Markdown renderer.
    Section 3 Phase 7 asks for a PDF artifact, and pulling in a full HTML/CSS
    rendering stack for typography would be the kind of scope creep Section 14
    warns against.
    """
    try:
        from fpdf import FPDF
    except ImportError as error:
        raise ToolError(
            "PDF generation is unavailable: fpdf2 is not installed in the agent runtime."
        ) from error

    pdf = FPDF(format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    def write(text: str, height: float, markdown: bool = False) -> None:
        """Write one full-width block.

        The cursor is reset to the left margin first: fpdf2 leaves it at the
        right edge after a cell, and a zero-width `multi_cell` there has no
        room to render and raises.

        `markdown=True` lets fpdf2 turn `**bold**` into actual bold rather
        than printing the asterisks. Headings are already handled by the
        caller, so they pass False and keep any asterisks literal.
        """
        safe = text.translate(_TRANSLITERATE).encode("latin-1", "replace").decode("latin-1")
        pdf.set_x(pdf.l_margin)
        pdf.multi_cell(0, height, safe, markdown=markdown)

    def rule() -> None:
        """A thematic break, drawn rather than spelled out in dashes."""
        pdf.ln(2)
        y = pdf.get_y()
        pdf.set_draw_color(200, 200, 200)
        pdf.line(pdf.l_margin, y, pdf.w - pdf.r_margin, y)
        pdf.ln(3)

    pdf.set_font("Helvetica", "B", 16)
    write(title, 9)
    pdf.ln(3)

    pdf.set_font("Helvetica", size=11)

    for line in body.splitlines() or [""]:
        # Minimal Markdown affordances: headings get weight, bullets survive.
        if line.startswith("### "):
            pdf.set_font("Helvetica", "B", 12)
            write(line[4:], 7)
            pdf.set_font("Helvetica", size=11)
        elif line.startswith("## "):
            pdf.set_font("Helvetica", "B", 13)
            write(line[3:], 8)
            pdf.set_font("Helvetica", size=11)
        elif line.startswith("# "):
            pdf.set_font("Helvetica", "B", 14)
            write(line[2:], 9)
            pdf.set_font("Helvetica", size=11)
        elif _RULE.match(line):
            rule()
        elif _TABLE_SEPARATOR.match(line):
            # The |---|---| under a table header carries no information.
            continue
        elif not line.strip():
            pdf.ln(4)
        else:
            write(line, 6, markdown=True)

    return bytes(pdf.output())


def rows_to_csv(rows: list[dict[str, Any]]) -> str:
    if not rows:
        raise ToolError("`rows` must contain at least one row.")
    if any(not isinstance(row, dict) for row in rows):
        raise ToolError("Every entry in `rows` must be an object.")

    # Union of keys in first-seen order, so a row missing a column does not
    # silently drop it from the header.
    columns: list[str] = []
    for row in rows:
        for key in row:
            if key not in columns:
                columns.append(key)

    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=columns, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({key: row.get(key, "") for key in columns})

    return buffer.getvalue()


class CreateArtifactTool(AgentTool):
    name = "create_artifact"
    description = (
        "Save a report, CSV or PDF as a durable artifact of this run. "
        "Use this for output the user should be able to keep or download, "
        "rather than for working notes."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "name": {
                "type": "string",
                "description": "A short file name without an extension, e.g. 'Framework comparison'.",
            },
            "format": {
                "type": "string",
                "enum": list(FORMATS),
                "description": "markdown, text, csv, json or pdf.",
            },
            "content": {
                "type": "string",
                "description": "The document body. Required for every format except csv-from-rows.",
            },
            "rows": {
                "type": "array",
                "items": {"type": "object"},
                "description": "For csv: an array of objects, one per row. Used instead of `content`.",
            },
            "title": {
                "type": "string",
                "description": "Heading for a PDF. Defaults to the name.",
            },
        },
        "required": ["name", "format"],
    }
    # Section 7: this writes a file and creates a durable record.
    default_permissions = ToolPermissions(mode="write")
    default_timeout_ms = 60_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        fmt = (input.get("format") or "").strip().lower()
        if fmt not in FORMATS:
            raise ToolError(f"`format` must be one of: {', '.join(FORMATS)}")

        name = _slug(str(input.get("name") or ""))
        content = input.get("content")
        rows = input.get("rows")

        if fmt == "csv" and isinstance(rows, list) and rows:
            body_text = rows_to_csv(rows)
        else:
            if not isinstance(content, str) or not content.strip():
                raise ToolError("`content` is required.")
            if len(content) > MAX_CONTENT_CHARS:
                raise ToolError(f"`content` must be under {MAX_CONTENT_CHARS} characters.")
            body_text = content

        filename = f"{name}{EXTENSIONS[fmt]}"

        try:
            relative = normalise_key(f"{ARTIFACT_DIR}/{filename}")
        except SandboxError as error:
            raise ToolError(str(error)) from error

        if fmt == "pdf":
            payload = render_pdf(str(input.get("title") or name), body_text)
        else:
            payload = body_text.encode("utf-8")

        try:
            byte_size = get_storage().write(context.workspace_id, relative, payload)
        except SandboxError as error:
            raise ToolError(str(error)) from error
        except OSError as error:
            raise ToolError(f"Could not save the artifact: {error}") from error

        artifact_id = await self._register(
            context=context,
            name=filename,
            kind="report" if fmt in ("markdown", "text") else fmt,
            mime_type=MIME_TYPES[fmt],
            storage_path=relative,
            byte_size=byte_size,
        )

        return {
            "artifactId": artifact_id,
            "name": filename,
            "format": fmt,
            "path": relative,
            "bytes": byte_size,
            "note": (
                "Saved. Tell the user it is available in Files."
                if artifact_id
                else "Saved to the workspace, but it could not be registered for download."
            ),
        }

    async def _register(
        self,
        *,
        context: ToolContext,
        name: str,
        kind: str,
        mime_type: str,
        storage_path: str,
        byte_size: int,
    ) -> str | None:
        """Record the artifact with the control plane.

        A registration failure is reported, not raised: the file exists and
        the work is done, so losing the run over a bookkeeping call would be
        the wrong trade.
        """
        settings = get_settings()

        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                response = await client.post(
                    f"{settings.api_internal_url}/internal/artifacts",
                    headers={
                        "Content-Type": "application/json",
                        "X-Internal-Token": settings.internal_api_token,
                    },
                    json={
                        "workspaceId": context.workspace_id,
                        "runId": context.storage_run_id,
                        "name": name,
                        "kind": kind,
                        "mimeType": mime_type,
                        "storagePath": storage_path,
                        "byteSize": byte_size,
                    },
                )

            if response.status_code >= 400:
                logger.warning(
                    "Artifact registration failed (%s): %s",
                    response.status_code,
                    response.text[:200],
                )
                return None

            return response.json().get("artifactId")

        except httpx.HTTPError as error:
            logger.warning("Artifact registration failed: %s", error)
            return None


def build_artifact_tools() -> list[AgentTool]:
    return [CreateArtifactTool()]


__all__ = [
    "CreateArtifactTool",
    "build_artifact_tools",
    "render_pdf",
    "rows_to_csv",
    "FORMATS",
]
