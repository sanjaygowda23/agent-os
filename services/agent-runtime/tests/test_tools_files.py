"""File tools and the workspace sandbox (roadmap Section 7).

The escape tests are the point of this file. If any of them fails, an agent can
read or write outside its workspace, which breaks both Section 7's "never
expose unrestricted host access" and the Section 10 tenant boundary.
"""

from __future__ import annotations

import pytest

from config import get_settings
from tools.base import ToolContext, ToolError
from tools.files import FileListTool, FileReadTool, FileSearchTool, FileWriteTool
from tools.sandbox import SandboxError, resolve_path, workspace_root


@pytest.fixture(autouse=True)
def sandbox_dir(tmp_path, monkeypatch):
    """Point the sandbox at a temp directory for every test in this module."""
    settings = get_settings()
    monkeypatch.setattr(settings, "tools_data_dir", str(tmp_path), raising=False)
    return tmp_path


def context(workspace: str = "ws-1") -> ToolContext:
    return ToolContext(run_id="r", workspace_id=workspace, agent_id="a", iteration=1)


# ---------------------------------------------------------------------------
# Containment
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [
        "../outside.txt",
        "../../etc/passwd",
        "notes/../../escape.txt",
        "/etc/passwd",
        "C:\\Windows\\win.ini",
        "\\\\server\\share\\file",
        "..",
    ],
)
def test_paths_that_escape_are_refused(path):
    with pytest.raises(SandboxError):
        resolve_path("ws-1", path)


def test_sibling_prefix_is_not_inside_the_sandbox(sandbox_dir):
    """"ws-1-evil" shares a string prefix with "ws-1" but is a different root."""
    root = workspace_root("ws-1")
    sibling = root.parent / "ws-1-evil"
    sibling.mkdir()

    with pytest.raises(SandboxError):
        resolve_path("ws-1", "../ws-1-evil/secret.txt")


def test_nested_paths_inside_the_sandbox_are_allowed():
    resolved = resolve_path("ws-1", "notes/2026/plan.md")
    assert resolved.is_relative_to(workspace_root("ws-1"))


def test_empty_path_is_refused():
    with pytest.raises(SandboxError):
        resolve_path("ws-1", "   ")


def test_workspace_id_cannot_traverse():
    with pytest.raises(SandboxError):
        workspace_root("../other")


# ---------------------------------------------------------------------------
# Read / write round-trip
# ---------------------------------------------------------------------------


async def test_write_then_read():
    await FileWriteTool().execute({"path": "notes/a.md", "content": "hello"}, context())
    result = await FileReadTool().execute({"path": "notes/a.md"}, context())

    assert result["content"] == "hello"
    assert result["path"] == "notes/a.md"


async def test_write_creates_parent_directories():
    result = await FileWriteTool().execute(
        {"path": "deep/nested/dir/file.txt", "content": "x"}, context()
    )
    assert result["path"] == "deep/nested/dir/file.txt"


async def test_append_mode():
    tool = FileWriteTool()
    await tool.execute({"path": "log.txt", "content": "one\n"}, context())
    await tool.execute({"path": "log.txt", "content": "two\n", "append": True}, context())

    result = await FileReadTool().execute({"path": "log.txt"}, context())
    assert result["content"] == "one\ntwo\n"


async def test_reading_a_missing_file_is_a_tool_error():
    with pytest.raises(ToolError, match="not found"):
        await FileReadTool().execute({"path": "nope.txt"}, context())


async def test_escape_attempt_through_a_tool_is_a_tool_error():
    with pytest.raises(ToolError):
        await FileReadTool().execute({"path": "../../../etc/passwd"}, context())


async def test_non_utf8_file_is_refused(sandbox_dir):
    root = workspace_root("ws-1")
    (root / "binary.dat").write_bytes(b"\xff\xfe\x00\x01")

    with pytest.raises(ToolError, match="UTF-8"):
        await FileReadTool().execute({"path": "binary.dat"}, context())


async def test_oversized_write_is_refused():
    with pytest.raises(ToolError, match="limit"):
        await FileWriteTool().execute({"path": "big.txt", "content": "x" * 1_000_001}, context())


# ---------------------------------------------------------------------------
# Tenant isolation on disk
# ---------------------------------------------------------------------------


async def test_workspaces_cannot_see_each_others_files():
    await FileWriteTool().execute({"path": "secret.txt", "content": "ws1 only"}, context("ws-1"))

    with pytest.raises(ToolError, match="not found"):
        await FileReadTool().execute({"path": "secret.txt"}, context("ws-2"))

    listing = await FileListTool().execute({}, context("ws-2"))
    assert listing["entries"] == []


# ---------------------------------------------------------------------------
# List and search
# ---------------------------------------------------------------------------


async def test_list_defaults_to_the_workspace_root():
    await FileWriteTool().execute({"path": "a.txt", "content": "a"}, context())
    await FileWriteTool().execute({"path": "sub/b.txt", "content": "b"}, context())

    listing = await FileListTool().execute({}, context())
    paths = {entry["path"] for entry in listing["entries"]}

    assert paths == {"a.txt", "sub"}


async def test_recursive_list():
    await FileWriteTool().execute({"path": "sub/b.txt", "content": "b"}, context())

    listing = await FileListTool().execute({"recursive": True}, context())
    paths = {entry["path"] for entry in listing["entries"]}

    assert "sub/b.txt" in paths


async def test_search_finds_text_and_reports_the_line():
    await FileWriteTool().execute(
        {"path": "doc.md", "content": "intro\nthe Answer is 42\noutro"}, context()
    )

    result = await FileSearchTool().execute({"query": "answer"}, context())

    assert result["matches"][0]["path"] == "doc.md"
    assert result["matches"][0]["line"] == 2


async def test_search_respects_the_glob():
    await FileWriteTool().execute({"path": "a.md", "content": "needle"}, context())
    await FileWriteTool().execute({"path": "b.txt", "content": "needle"}, context())

    result = await FileSearchTool().execute({"query": "needle", "glob": "*.md"}, context())

    assert [match["path"] for match in result["matches"]] == ["a.md"]


async def test_search_skips_binary_files(sandbox_dir):
    root = workspace_root("ws-1")
    (root / "blob.bin").write_bytes(b"\xff\xfe needle")
    await FileWriteTool().execute({"path": "ok.txt", "content": "needle"}, context())

    result = await FileSearchTool().execute({"query": "needle"}, context())

    assert [match["path"] for match in result["matches"]] == ["ok.txt"]


# ---------------------------------------------------------------------------
# Section 7: declared modes
# ---------------------------------------------------------------------------


def test_read_tools_declare_read_and_write_tools_declare_write():
    assert FileReadTool().default_permissions.mode == "read"
    assert FileListTool().default_permissions.mode == "read"
    assert FileSearchTool().default_permissions.mode == "read"
    assert FileWriteTool().default_permissions.mode == "write"
