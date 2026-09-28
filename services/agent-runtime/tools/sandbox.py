"""Per-workspace file sandbox.

Roadmap Section 7: "Never expose unrestricted host access to an agent."

This is the local half of tools/storage.py: `resolve_path` confines a path to
`<tools_data_dir>/<workspace_id>`. The workspace segment also keeps the
Section 10 tenant boundary intact on disk, not just in SQL - one workspace's
agent cannot read another's files.

Tools no longer call this directly. They go through tools/storage.py, which
validates the key and then hands it either here or to an S3-compatible
bucket, depending on STORAGE_BACKEND. Everything below therefore applies to
the local backend only; the bucket's equivalent is a `<workspace_id>/` key
prefix, and the shared string rules live in `storage.normalise_key`.

See docs/decisions/0007-file-sandbox-root.md.
"""

from __future__ import annotations

import re
from pathlib import Path

from config import REPO_ROOT, get_settings

# Belt and braces alongside the containment check below: no drive letters, no
# UNC prefixes, no NUL.
_SUSPICIOUS = re.compile(r"(^[a-zA-Z]:)|(^\\\\)|\x00")


class SandboxError(ValueError):
    """A path escaped, or could not be placed inside, the workspace sandbox."""


def data_root() -> Path:
    """Where the per-workspace sandboxes live.

    A relative TOOLS_DATA_DIR is resolved against the repository root, not the
    process's working directory. The runtime starts from
    `services/agent-runtime` and the API from `apps/api`, so resolving against
    the cwd would give each of them a different directory - and an artifact
    written by one would be invisible to the other.
    """
    configured = Path(get_settings().tools_data_dir)
    return configured.resolve() if configured.is_absolute() else (REPO_ROOT / configured).resolve()


def workspace_root(workspace_id: str) -> Path:
    """The sandbox root for a workspace, created on first use."""
    if not workspace_id or "/" in workspace_id or "\\" in workspace_id or ".." in workspace_id:
        raise SandboxError("Invalid workspace id.")

    root = data_root() / workspace_id
    root.mkdir(parents=True, exist_ok=True)
    return root


def resolve_path(workspace_id: str, relative: str) -> Path:
    """Resolve a caller-supplied path inside the workspace sandbox.

    Rejects absolute paths, drive letters, UNC paths and anything that escapes
    the root once symlinks are resolved - `..`, a symlink pointing out, or a
    path that merely shares a prefix with the root's name.
    """
    if not isinstance(relative, str) or not relative.strip():
        raise SandboxError("A path is required.")

    if _SUSPICIOUS.search(relative):
        raise SandboxError("Absolute and UNC paths are not allowed.")

    candidate = Path(relative.strip().replace("\\", "/"))
    if candidate.is_absolute():
        raise SandboxError("Absolute paths are not allowed.")

    root = workspace_root(workspace_id)

    # strict=False so a not-yet-created file still resolves; symlinks along
    # the existing prefix are still followed, which is the case that matters.
    resolved = (root / candidate).resolve(strict=False)

    # Path.is_relative_to compares parts, so "/data/ws1-evil" is correctly not
    # inside "/data/ws1" - a plain string prefix check would accept it.
    if resolved != root and not resolved.is_relative_to(root):
        raise SandboxError("Path escapes the workspace sandbox.")

    return resolved


def to_relative(workspace_id: str, path: Path) -> str:
    """Render a resolved path back the way the agent addressed it."""
    return path.relative_to(workspace_root(workspace_id)).as_posix()
