"""The storage seam (roadmap Section 8: object storage).

Two things are being pinned here.

First, key validation. On the local backend an escape attempt is caught twice
- once on the string, once after the path resolves - so a gap in the string
rules is invisible. On S3 there is no second check: the key is sent as given
and the bucket will happily store `ws-1/../ws-2/secret`. So the string rules
are tested directly.

Second, that both backends answer the same questions the same way. The S3
backend is exercised against a stub client rather than a live bucket, which
covers the key arithmetic and the read-modify-write append without needing
credentials in CI.
"""

from __future__ import annotations

import datetime as dt

import pytest
from botocore.exceptions import ClientError

from config import get_settings
from tools.files import _directory_view
from tools.sandbox import SandboxError
from tools.storage import LocalStorage, S3Storage, StoredFile, normalise_key


@pytest.fixture(autouse=True)
def sandbox_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "tools_data_dir", str(tmp_path), raising=False)
    return tmp_path


# ---------------------------------------------------------------------------
# Key validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [
        "../outside.txt",
        "../../etc/passwd",
        "notes/../../escape.txt",
        "notes/../notes/ok.txt",  # rejected, not resolved: a bucket has no ".."
        "/etc/passwd",
        "C:\\Windows\\win.ini",
        "\\\\server\\share\\file",
        "//server/share",
        "..",
        "",
        "   ",
    ],
)
def test_keys_that_escape_are_refused(path):
    with pytest.raises(SandboxError):
        normalise_key(path)


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("notes/todo.md", "notes/todo.md"),
        ("notes\\todo.md", "notes/todo.md"),
        ("./notes//todo.md", "notes/todo.md"),
        ("  report.csv  ", "report.csv"),
    ],
)
def test_keys_are_normalised(given, expected):
    assert normalise_key(given) == expected


@pytest.mark.parametrize("workspace", ["", "../other", "a/b", "a\\b"])
def test_invalid_workspace_ids_are_refused(workspace):
    with pytest.raises(SandboxError):
        LocalStorage().write(workspace, "a.txt", b"x")


# ---------------------------------------------------------------------------
# A stub S3, so the key arithmetic is testable without a bucket
# ---------------------------------------------------------------------------


def _missing(code: str) -> ClientError:
    """The real botocore error, so the stub fails the way a bucket does.

    Raising a look-alike would pass whatever `except` clause storage.py has
    and prove nothing about whether it catches the exception boto3 throws.
    """
    return ClientError({"Error": {"Code": code}}, "GetObject")


class _StubS3:
    """Enough of the boto3 client surface for the calls S3Storage makes."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def put_object(self, *, Bucket, Key, Body, ContentLength):  # noqa: N803
        self.objects[Key] = Body.read()

    def get_object(self, *, Bucket, Key):  # noqa: N803
        if Key not in self.objects:
            raise _missing("NoSuchKey")
        return {"Body": _Body(self.objects[Key])}

    def head_object(self, *, Bucket, Key):  # noqa: N803
        if Key not in self.objects:
            raise _missing("404")
        return {}

    def delete_object(self, *, Bucket, Key):  # noqa: N803
        self.objects.pop(Key, None)

    def get_paginator(self, _name):
        return self

    def paginate(self, *, Bucket, Prefix):  # noqa: N803
        yield {
            "Contents": [
                {"Key": key, "Size": len(value), "LastModified": dt.datetime(2026, 1, 1)}
                for key, value in sorted(self.objects.items())
                if key.startswith(Prefix)
            ]
        }


class _Body:
    def __init__(self, data: bytes) -> None:
        self._data = data

    def read(self) -> bytes:
        return self._data


@pytest.fixture
def s3():
    storage = S3Storage.__new__(S3Storage)
    storage._bucket = "test-bucket"
    storage._prefix = "workspaces"
    storage._client = _StubS3()
    return storage


def test_s3_keys_are_prefixed_by_workspace(s3):
    s3.write("ws-1", "notes/todo.md", b"hello")
    assert list(s3._client.objects) == ["workspaces/ws-1/notes/todo.md"]


def test_s3_read_round_trips(s3):
    s3.write("ws-1", "a.txt", b"hello")
    assert s3.read("ws-1", "a.txt") == b"hello"


def test_s3_missing_object_raises_file_not_found(s3):
    with pytest.raises(FileNotFoundError):
        s3.read("ws-1", "nope.txt")


def test_s3_append_is_read_modify_write(s3):
    s3.write("ws-1", "log.txt", b"one\n")
    s3.write("ws-1", "log.txt", b"two\n", append=True)
    assert s3.read("ws-1", "log.txt") == b"one\ntwo\n"


def test_s3_append_to_a_missing_object_creates_it(s3):
    s3.write("ws-1", "log.txt", b"one\n", append=True)
    assert s3.read("ws-1", "log.txt") == b"one\n"


def test_s3_listing_is_scoped_to_one_workspace(s3):
    s3.write("ws-1", "mine.txt", b"a")
    s3.write("ws-2", "theirs.txt", b"b")

    assert [entry.key for entry in s3.list("ws-1")] == ["mine.txt"]


def test_s3_exists_and_delete(s3):
    s3.write("ws-1", "a.txt", b"x")
    assert s3.exists("ws-1", "a.txt")

    s3.delete("ws-1", "a.txt")
    assert not s3.exists("ws-1", "a.txt")


def test_s3_refuses_a_key_that_would_escape_the_prefix(s3):
    with pytest.raises(SandboxError):
        s3.write("ws-1", "../ws-2/secret.txt", b"x")


# ---------------------------------------------------------------------------
# Both backends answer the same question the same way
# ---------------------------------------------------------------------------


def test_local_and_s3_listings_agree(s3):
    local = LocalStorage()
    for storage in (local, s3):
        storage.write("ws-1", "notes/todo.md", b"a")
        storage.write("ws-1", "report.csv", b"bb")

    assert [(entry.key, entry.size) for entry in local.list("ws-1")] == [
        (entry.key, entry.size) for entry in s3.list("ws-1")
    ]


# ---------------------------------------------------------------------------
# Directories, reconstructed from keys
# ---------------------------------------------------------------------------


def _files(*keys: str) -> list[StoredFile]:
    return [StoredFile(key=key, size=1) for key in keys]


def test_shallow_listing_collapses_subdirectories():
    view = _directory_view(_files("a.txt", "notes/todo.md", "notes/2026/plan.md"), "", False)

    assert view == [
        {"path": "a.txt", "type": "file", "bytes": 1},
        {"path": "notes", "type": "directory", "bytes": None},
    ]


def test_recursive_listing_includes_every_level():
    view = _directory_view(_files("notes/2026/plan.md"), "", True)

    assert view == [
        {"path": "notes", "type": "directory", "bytes": None},
        {"path": "notes/2026", "type": "directory", "bytes": None},
        {"path": "notes/2026/plan.md", "type": "file", "bytes": 1},
    ]


def test_listing_under_a_prefix_is_relative_to_nothing():
    """Paths stay workspace-relative, so they can be fed straight back in."""
    view = _directory_view(_files("notes/todo.md", "other/x.md"), "notes", False)

    assert view == [{"path": "notes/todo.md", "type": "file", "bytes": 1}]


def test_a_sibling_prefix_is_not_inside_the_directory():
    """"notes-old" shares a string prefix with "notes" but is a different one."""
    view = _directory_view(_files("notes/todo.md", "notes-old/todo.md"), "notes", True)

    assert view == [{"path": "notes/todo.md", "type": "file", "bytes": 1}]
