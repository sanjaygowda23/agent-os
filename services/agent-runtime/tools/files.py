"""File tools (roadmap Section 3, Phase 2: "File read/write/list/search").

Every path goes through tools/storage.py, which validates it and then hands
it to whichever backend is configured - the per-workspace directory, or an
S3-compatible bucket under a `<workspace_id>/` key prefix. Either way an agent
can only reach its own workspace. Section 7: never unrestricted host access.

Phase 2 lists read, write, list and search - there is deliberately no delete
tool. Section 7 names deleting files as the example of an action needing
approval, and approvals are Step 8.
"""

from __future__ import annotations

import fnmatch
import posixpath
from typing import Any

from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError
from tools.sandbox import SandboxError
from tools.storage import StoredFile, get_storage, normalise_key

# A single file an agent reads or writes in one call. Large enough for source
# and documents, small enough not to blow the context window or the disk.
MAX_FILE_BYTES = 1_000_000
MAX_LIST_ENTRIES = 500
MAX_SEARCH_MATCHES = 100

# How many files a single search will open. On the local backend this is
# cheap; on S3 every one is a network round trip, so it is bounded.
MAX_SEARCH_SCANNED = 300

# Anything not decodable as UTF-8 is refused rather than mangled: the model
# can only act on text.
ENCODING = "utf-8"


def _guard(fn, *args, **kwargs):
    """Translate a sandbox rejection into a message meant for the model."""
    try:
        return fn(*args, **kwargs)
    except SandboxError as error:
        raise ToolError(str(error)) from error


def _decode(raw: bytes) -> str:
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
        key = _guard(normalise_key, input.get("path", ""))

        try:
            raw = _guard(get_storage().read, context.workspace_id, key)
        except FileNotFoundError as error:
            raise ToolError("File not found.") from error
        except IsADirectoryError as error:
            raise ToolError("That path is a directory, not a file.") from error
        except PermissionError as error:
            raise ToolError("Permission denied.") from error

        content = _decode(raw)
        return {"path": key, "content": content, "bytes": len(raw)}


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

        key = _guard(normalise_key, input.get("path", ""))
        append = bool(input.get("append"))

        try:
            written = _guard(get_storage().write, context.workspace_id, key, encoded, append=append)
        except IsADirectoryError as error:
            raise ToolError("That path is a directory.") from error
        except PermissionError as error:
            raise ToolError("Permission denied.") from error

        return {"path": key, "bytes": written, "appended": append}


def _directory_view(files: list[StoredFile], prefix: str, recursive: bool) -> list[dict[str, Any]]:
    """Turn a flat list of keys into the entries the tool has always returned.

    Object storage has no directories, only keys that happen to contain
    slashes. The tool's contract predates the S3 backend and callers - the
    model included - expect `type: "directory"` rows, so the implied
    directories are reconstructed from the key prefixes. The local backend
    goes through the same code, so both report the same shape.
    """
    base = f"{prefix}/" if prefix else ""
    entries: dict[str, dict[str, Any]] = {}

    for file in files:
        if base and not file.key.startswith(base):
            continue

        remainder = file.key[len(base) :]
        if not remainder:
            continue

        if recursive:
            entries[file.key] = {"path": file.key, "type": "file", "bytes": file.size}
            # Every directory on the way down is a row of its own.
            parent = posixpath.dirname(remainder)
            while parent:
                full = f"{base}{parent}"
                entries.setdefault(full, {"path": full, "type": "directory", "bytes": None})
                parent = posixpath.dirname(parent)
        elif "/" in remainder:
            full = f"{base}{remainder.split('/', 1)[0]}"
            entries.setdefault(full, {"path": full, "type": "directory", "bytes": None})
        else:
            entries[file.key] = {"path": file.key, "type": "file", "bytes": file.size}

    return [entries[key] for key in sorted(entries)]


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
        at_root = requested in ("", ".", "/")
        prefix = "" if at_root else _guard(normalise_key, requested)

        files = _guard(get_storage().list, context.workspace_id, prefix)

        # A prefix that matches nothing is either a missing directory or a
        # file addressed as one. Distinguishing them needs an extra lookup,
        # which is worth it: "not found" and "that's a file" send the model
        # in different directions.
        if not files and not at_root:
            if _guard(get_storage().exists, context.workspace_id, prefix):
                raise ToolError("That path is a file, not a directory.")
            raise ToolError("Directory not found.")

        entries = _directory_view(files, prefix, bool(input.get("recursive")))
        truncated = len(entries) > MAX_LIST_ENTRIES

        return {
            "path": prefix or ".",
            "entries": entries[:MAX_LIST_ENTRIES],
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
        storage = get_storage()

        matches: list[dict[str, Any]] = []
        truncated = False
        scanned = 0

        for file in _guard(storage.list, context.workspace_id):
            if len(matches) >= MAX_SEARCH_MATCHES or scanned >= MAX_SEARCH_SCANNED:
                truncated = True
                break

            # The glob matches the filename, as it always has - `*.md` should
            # find notes/todo.md, not just todo.md at the root.
            if not fnmatch.fnmatch(posixpath.basename(file.key), pattern):
                continue
            if file.size > MAX_FILE_BYTES:
                continue

            scanned += 1

            try:
                text = storage.read(context.workspace_id, file.key).decode(ENCODING)
            except (UnicodeDecodeError, OSError, FileNotFoundError):
                # Binary or unreadable files are skipped, not an error.
                continue

            for number, line in enumerate(text.splitlines(), start=1):
                if needle in line.lower():
                    matches.append(
                        {"path": file.key, "line": number, "text": line.strip()[:300]}
                    )
                    break  # One hit per file keeps the result readable.

        return {"query": query, "matches": matches, "truncated": truncated}
