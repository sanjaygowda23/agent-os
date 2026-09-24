"""File tools (roadmap Section 3, Phase 2: "File read/write/list/search").

Every path goes through tools/sandbox.py, so an agent can only reach
`<tools_data_dir>/<workspace_id>`. Section 7: never unrestricted host access.

Phase 2 lists read, write, list and search - there is deliberately no delete
tool. Section 7 names deleting files as the example of an action needing
approval, and approvals are Step 8.
"""

from __future__ import annotations

import fnmatch
from pathlib import Path
from typing import Any

from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError
from tools.sandbox import SandboxError, resolve_path, to_relative, workspace_root

# A single file an agent reads or writes in one call. Large enough for source
# and documents, small enough not to blow the context window or the disk.
MAX_FILE_BYTES = 1_000_000
MAX_LIST_ENTRIES = 500
MAX_SEARCH_MATCHES = 100

# Anything not decodable as UTF-8 is refused rather than mangled: the model
# can only act on text.
ENCODING = "utf-8"


def _guard(fn, *args):
    """Translate a sandbox rejection into a message meant for the model."""
    try:
        return fn(*args)
    except SandboxError as error:
        raise ToolError(str(error)) from error


def _read_text(path: Path) -> str:
    try:
        raw = path.read_bytes()
    except FileNotFoundError as error:
        raise ToolError("File not found.") from error
    except IsADirectoryError as error:
        raise ToolError("That path is a directory, not a file.") from error
    except PermissionError as error:
        raise ToolError("Permission denied.") from error

    if len(raw) > MAX_FILE_BYTES:
        raise ToolError(f"File is larger than the {MAX_FILE_BYTES} byte limit.")

    try:
        return raw.decode(ENCODING)
    except UnicodeDecodeError as error:
        raise ToolError("File is not UTF-8 text.") from error


class FileReadTool(AgentTool):
    name = "file_read"
    description = "Read a UTF-8 text file from the workspace file area."
    input_schema = {
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "Path relative to the workspace file area, e.g. notes/todo.md",
            }
        },
        "required": ["path"],
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 10_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        path = _guard(resolve_path, context.workspace_id, input.get("path", ""))
        content = _read_text(path)

        return {
            "path": to_relative(context.workspace_id, path),
            "content": content,
            "bytes": len(content.encode(ENCODING)),
        }


class FileWriteTool(AgentTool):
    name = "file_write"
    description = (
        "Write a UTF-8 text file in the workspace file area, creating parent "
        "directories as needed. Overwrites an existing file."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "Path relative to the workspace file area."},
            "content": {"type": "string", "description": "Full file contents to write."},
            "append": {
                "type": "boolean",
                "description": "Append instead of overwriting. Defaults to false.",
            },
        },
        "required": ["path", "content"],
    }
    # Section 7: this is a write operation and says so.
    default_permissions = ToolPermissions(mode="write")
    default_timeout_ms = 10_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        content = input.get("content")
        if not isinstance(content, str):
            raise ToolError("`content` must be a string.")

        encoded = content.encode(ENCODING)
        if len(encoded) > MAX_FILE_BYTES:
            raise ToolError(f"Content exceeds the {MAX_FILE_BYTES} byte limit.")

        path = _guard(resolve_path, context.workspace_id, input.get("path", ""))

        if path.is_dir():
            raise ToolError("That path is a directory.")

        path.parent.mkdir(parents=True, exist_ok=True)

        mode = "a" if input.get("append") else "w"
        with path.open(mode, encoding=ENCODING, newline="") as handle:
            handle.write(content)

        return {
            "path": to_relative(context.workspace_id, path),
            "bytes": path.stat().st_size,
            "appended": bool(input.get("append")),
        }


class FileListTool(AgentTool):
    name = "file_list"
    description = "List files and directories in the workspace file area."
    input_schema = {
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "Directory relative to the workspace file area. Defaults to the root.",
            },
            "recursive": {"type": "boolean", "description": "Descend into subdirectories."},
        },
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 10_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        requested = (input.get("path") or "").strip()

        if requested in ("", ".", "/"):
            directory = workspace_root(context.workspace_id)
        else:
            directory = _guard(resolve_path, context.workspace_id, requested)

        if not directory.exists():
            raise ToolError("Directory not found.")
        if not directory.is_dir():
            raise ToolError("That path is a file, not a directory.")

        walker = directory.rglob("*") if input.get("recursive") else directory.iterdir()

        entries: list[dict[str, Any]] = []
        truncated = False

        for entry in sorted(walker):
            if len(entries) >= MAX_LIST_ENTRIES:
                truncated = True
                break

            entries.append(
                {
                    "path": to_relative(context.workspace_id, entry),
                    "type": "directory" if entry.is_dir() else "file",
                    "bytes": entry.stat().st_size if entry.is_file() else None,
                }
            )

        return {
            "path": to_relative(context.workspace_id, directory) or ".",
            "entries": entries,
            "truncated": truncated,
        }


class FileSearchTool(AgentTool):
    name = "file_search"
    description = (
        "Search the workspace file area for text, optionally limited to files "
        "matching a glob such as *.md."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Text to find. Case-insensitive."},
            "glob": {
                "type": "string",
                "description": "Filename pattern to search, e.g. *.md. Defaults to all files.",
            },
        },
        "required": ["query"],
    }
    default_permissions = ToolPermissions(mode="read")
    default_timeout_ms = 20_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        query = (input.get("query") or "").strip()
        if not query:
            raise ToolError("`query` is required.")

        pattern = input.get("glob") or "*"
        needle = query.lower()
        root = workspace_root(context.workspace_id)

        matches: list[dict[str, Any]] = []
        truncated = False

        for path in sorted(root.rglob("*")):
            if len(matches) >= MAX_SEARCH_MATCHES:
                truncated = True
                break

            if not path.is_file() or not fnmatch.fnmatch(path.name, pattern):
                continue

            try:
                text = path.read_bytes().decode(ENCODING)
            except (UnicodeDecodeError, OSError):
                # Binary or unreadable files are skipped, not an error.
                continue

            for number, line in enumerate(text.splitlines(), start=1):
                if needle in line.lower():
                    matches.append(
                        {
                            "path": to_relative(context.workspace_id, path),
                            "line": number,
                            "text": line.strip()[:300],
                        }
                    )
                    break  # One hit per file keeps the result readable.

        return {"query": query, "matches": matches, "truncated": truncated}
