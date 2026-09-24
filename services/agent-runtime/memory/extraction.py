"""Document extraction and cleaning (roadmap Section 3, Phase 4).

> PDF, DOCX, TXT, Markdown and CSV uploads
> Document extraction and cleaning

Five formats, one output: plain text with normalised whitespace, ready for
chunking. Cleaning matters as much as extraction - PDF text layers arrive with
hyphenated line breaks, page furniture and hard wrapping, all of which ruin
both chunk boundaries and embedding quality.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field

SUPPORTED_TYPES = ("pdf", "docx", "txt", "markdown", "csv")

EXTENSION_TYPES = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".txt": "txt",
    ".text": "txt",
    ".md": "markdown",
    ".markdown": "markdown",
    ".csv": "csv",
}

MIME_TYPES = {
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "text/plain": "txt",
    "text/markdown": "markdown",
    "text/csv": "csv",
}

# Rows rendered from a CSV before it is truncated; a large spreadsheet would
# otherwise produce thousands of near-identical chunks.
MAX_CSV_ROWS = 2_000

_HYPHEN_BREAK = re.compile(r"(\w)-\n(\w)")
_SINGLE_NEWLINE = re.compile(r"(?<!\n)\n(?!\n)")
_MANY_NEWLINES = re.compile(r"\n{3,}")
_TRAILING_SPACE = re.compile(r"[ \t]+\n")
_MANY_SPACES = re.compile(r"[ \t]{2,}")
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class ExtractionError(ValueError):
    """The file could not be read as the type it claims to be."""


@dataclass
class ExtractedDocument:
    source_type: str
    text: str
    metadata: dict = field(default_factory=dict)


def detect_type(filename: str, mime_type: str = "") -> str:
    """Decide which extractor to use, extension first.

    The browser's declared MIME type is unreliable - `.md` commonly arrives as
    `application/octet-stream` - so the extension wins where it is recognised.
    """
    lowered = filename.lower()

    for extension, source_type in EXTENSION_TYPES.items():
        if lowered.endswith(extension):
            return source_type

    normalised = (mime_type or "").split(";")[0].strip().lower()
    if normalised in MIME_TYPES:
        return MIME_TYPES[normalised]

    raise ExtractionError(
        f"Unsupported file type. Supported: {', '.join(sorted(set(EXTENSION_TYPES)))}"
    )


def clean_text(raw: str) -> str:
    """Normalise extracted text so chunking sees real structure.

    Order matters: hyphenated line breaks are rejoined before single newlines
    are unwrapped, or "inter-\\nnational" would become "inter- national".
    """
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = _CONTROL.sub("", text)
    text = _HYPHEN_BREAK.sub(r"\1\2", text)

    # A lone newline inside a paragraph is hard wrapping, not a break. A blank
    # line is a real paragraph boundary, which chunking depends on.
    text = _SINGLE_NEWLINE.sub(" ", text)

    text = _TRAILING_SPACE.sub("\n", text)
    text = _MANY_SPACES.sub(" ", text)
    text = _MANY_NEWLINES.sub("\n\n", text)

    return text.strip()


def _extract_pdf(data: bytes) -> ExtractedDocument:
    try:
        from pypdf import PdfReader
    except ImportError as error:  # pragma: no cover - dependency is declared
        raise ExtractionError("PDF support requires the pypdf package.") from error

    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception as error:
        raise ExtractionError(f"Could not read the PDF: {error}") from error

    if reader.is_encrypted:
        # An empty-password decrypt covers PDFs that are "protected" but not
        # actually locked, which is common for exported reports.
        try:
            reader.decrypt("")
        except Exception as error:
            raise ExtractionError("The PDF is password protected.") from error

    pages: list[str] = []
    for page in reader.pages:
        try:
            pages.append(page.extract_text() or "")
        except Exception:
            # One unreadable page should not lose the whole document.
            pages.append("")

    text = clean_text("\n\n".join(pages))

    if not text:
        raise ExtractionError(
            "No text could be extracted. This is usually a scanned PDF, which "
            "needs OCR."
        )

    return ExtractedDocument(
        source_type="pdf",
        text=text,
        metadata={"pages": len(reader.pages)},
    )


def _extract_docx(data: bytes) -> ExtractedDocument:
    try:
        import docx
    except ImportError as error:  # pragma: no cover - dependency is declared
        raise ExtractionError("DOCX support requires the python-docx package.") from error

    try:
        document = docx.Document(io.BytesIO(data))
    except Exception as error:
        raise ExtractionError(f"Could not read the DOCX: {error}") from error

    blocks = [paragraph.text for paragraph in document.paragraphs]

    # Tables carry real content in most documents; rendering them as pipe rows
    # keeps the row/column relationship legible to the model.
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells]
            if any(cells):
                blocks.append(" | ".join(cells))

    text = clean_text("\n\n".join(block for block in blocks if block.strip()))

    if not text:
        raise ExtractionError("The document contains no text.")

    return ExtractedDocument(
        source_type="docx",
        text=text,
        metadata={"paragraphs": len(document.paragraphs), "tables": len(document.tables)},
    )


def _decode(data: bytes) -> str:
    for encoding in ("utf-8", "utf-8-sig", "cp1252", "latin-1"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ExtractionError("The file is not readable as text.")


def _extract_text(data: bytes, source_type: str) -> ExtractedDocument:
    # Markdown is kept as-is: its structure (headings, lists) is meaningful to
    # the model, and stripping it would lose more than it gains.
    text = clean_text(_decode(data))

    if not text:
        raise ExtractionError("The file is empty.")

    return ExtractedDocument(source_type=source_type, text=text, metadata={})


def _extract_csv(data: bytes) -> ExtractedDocument:
    decoded = _decode(data)

    try:
        dialect = csv.Sniffer().sniff(decoded[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel

    reader = csv.reader(io.StringIO(decoded), dialect)

    try:
        rows = list(reader)
    except csv.Error as error:
        raise ExtractionError(f"Could not parse the CSV: {error}") from error

    if not rows:
        raise ExtractionError("The CSV is empty.")

    header, *body = rows
    truncated = len(body) > MAX_CSV_ROWS
    body = body[:MAX_CSV_ROWS]

    # Rendered as "column: value" per row rather than as a raw table: a bare
    # row of numbers embeds almost identically to every other row, whereas
    # labelled values retain meaning in isolation.
    lines: list[str] = []
    for row in body:
        pairs = [
            f"{name.strip()}: {value.strip()}"
            for name, value in zip(header, row)
            if value.strip()
        ]
        if pairs:
            lines.append("; ".join(pairs))

    text = "\n\n".join(lines)
    if not text:
        raise ExtractionError("The CSV contains no data rows.")

    return ExtractedDocument(
        source_type="csv",
        text=text,
        metadata={
            "columns": [name.strip() for name in header],
            "rows": len(body),
            "truncated": truncated,
        },
    )


def extract(data: bytes, filename: str, mime_type: str = "") -> ExtractedDocument:
    """Extract and clean one uploaded file."""
    if not data:
        raise ExtractionError("The file is empty.")

    source_type = detect_type(filename, mime_type)

    if source_type == "pdf":
        return _extract_pdf(data)
    if source_type == "docx":
        return _extract_docx(data)
    if source_type == "csv":
        return _extract_csv(data)
    return _extract_text(data, source_type)
