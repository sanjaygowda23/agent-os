"""Where a workspace's files actually live.

Section 8 names object storage in the stack. Until now "storage" meant a
directory on the machine running the runtime, which works for one process on
one box and stops working the moment the runtime and the API are not that
same box — or the moment there are two runtimes.

This module is the seam. Both backends take the same workspace-relative key,
and `STORAGE_BACKEND` decides which one runs:

  local  the per-workspace directory under TOOLS_DATA_DIR (the default, and
         what the tests use — no network, no credentials)
  s3     any S3-compatible endpoint: Backblaze B2, Cloudflare R2, MinIO, AWS

Path validation stays shared and happens before either backend sees a key, so
an agent cannot escape its workspace whichever one is in use. On S3 the
"escape" would be writing under another tenant's prefix, which is the same
bug wearing different clothes.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Protocol

from config import get_settings

from .sandbox import SandboxError, resolve_path, workspace_root

# Absolute paths, drive letters and UNC paths, rejected before anything else.
_SUSPICIOUS = re.compile(r"^(?:[a-zA-Z]:|[\\/]{2}|[\\/])")


@dataclass(frozen=True)
class StoredFile:
    """One entry in a listing."""

    key: str
    size: int
    modified: float | None = None


def normalise_key(relative: str) -> str:
    """Validate a caller-supplied path and return it as a clean relative key.

    The same rules the filesystem sandbox applies, expressed on the string so
    they hold for object storage too — a bucket has no notion of "inside a
    directory", so `..` has to be rejected rather than resolved away.
    """
    if not isinstance(relative, str) or not relative.strip():
        raise SandboxError("A path is required.")

    if _SUSPICIOUS.search(relative):
        raise SandboxError("Absolute and UNC paths are not allowed.")

    parts: list[str] = []
    for part in relative.strip().replace("\\", "/").split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise SandboxError("Path escapes the workspace sandbox.")
        parts.append(part)

    if not parts:
        raise SandboxError("A path is required.")

    return "/".join(parts)


def _guard_workspace(workspace_id: str) -> str:
    if not workspace_id or "/" in workspace_id or "\\" in workspace_id or ".." in workspace_id:
        raise SandboxError("Invalid workspace id.")
    return workspace_id


class Storage(Protocol):
    """What the tools need. Deliberately small."""

    def read(self, workspace_id: str, key: str) -> bytes: ...
    def write(self, workspace_id: str, key: str, data: bytes, *, append: bool = False) -> int: ...
    def exists(self, workspace_id: str, key: str) -> bool: ...
    def delete(self, workspace_id: str, key: str) -> None: ...
    def list(self, workspace_id: str, prefix: str = "") -> list[StoredFile]: ...
    def describe(self) -> str: ...


class LocalStorage:
    """The per-workspace directory. The default, and what the tests use."""

    def _path(self, workspace_id: str, key: str) -> Path:
        # Normalised first so both backends refuse the same strings, then
        # resolved by the sandbox, which re-checks containment after symlinks
        # - something no amount of string inspection can do.
        return resolve_path(workspace_id, normalise_key(key))

    def read(self, workspace_id: str, key: str) -> bytes:
        path = self._path(workspace_id, key)
        if not path.is_file():
            raise FileNotFoundError(key)
        return path.read_bytes()

    def write(self, workspace_id: str, key: str, data: bytes, *, append: bool = False) -> int:
        path = self._path(workspace_id, key)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("ab" if append else "wb") as handle:
            handle.write(data)
        return path.stat().st_size

    def exists(self, workspace_id: str, key: str) -> bool:
        return self._path(workspace_id, key).is_file()

    def delete(self, workspace_id: str, key: str) -> None:
        path = self._path(workspace_id, key)
        if path.is_file():
            path.unlink()

    def list(self, workspace_id: str, prefix: str = "") -> list[StoredFile]:
        root = workspace_root(workspace_id)
        base = root if not prefix.strip() else self._path(workspace_id, prefix)
        if not base.exists():
            return []

        entries: list[StoredFile] = []
        for path in sorted(base.rglob("*")):
            if not path.is_file():
                continue
            stat = path.stat()
            entries.append(
                StoredFile(
                    key=path.relative_to(root).as_posix(),
                    size=stat.st_size,
                    modified=stat.st_mtime,
                )
            )
        return entries

    def describe(self) -> str:
        return "local"


class S3Storage:
    """Any S3-compatible bucket.

    One bucket holds every workspace, separated by a `<workspace_id>/` key
    prefix — the same boundary the directory layout gave us, expressed as a
    prefix. That is why `normalise_key` refuses `..` outright: on a filesystem
    it would be resolved and then caught, but a bucket would happily store an
    object whose key literally contains `../`, and a later listing of another
    workspace could surface it.
    """

    def __init__(self, settings) -> None:  # noqa: ANN001 - Settings, avoids a cycle
        import boto3
        from botocore.config import Config

        if not settings.s3_bucket:
            raise SandboxError("S3_BUCKET is not set, but STORAGE_BACKEND is 's3'.")

        self._bucket = settings.s3_bucket
        self._prefix = settings.s3_prefix.strip("/")
        self._client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint or None,
            region_name=settings.s3_region or None,
            aws_access_key_id=settings.s3_access_key_id or None,
            aws_secret_access_key=settings.s3_secret_access_key or None,
            # Backblaze B2 and most other S3-compatible services want path
            # style; virtual-host style assumes the bucket is a subdomain.
            config=Config(
                signature_version="s3v4",
                s3={"addressing_style": "path" if settings.s3_force_path_style else "auto"},
                retries={"max_attempts": 3, "mode": "standard"},
            ),
        )

    def _key(self, workspace_id: str, key: str) -> str:
        parts = [self._prefix, _guard_workspace(workspace_id), normalise_key(key)]
        return "/".join(part for part in parts if part)

    def read(self, workspace_id: str, key: str) -> bytes:
        from botocore.exceptions import ClientError

        try:
            response = self._client.get_object(Bucket=self._bucket, Key=self._key(workspace_id, key))
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                raise FileNotFoundError(key) from error
            raise
        return response["Body"].read()

    def write(self, workspace_id: str, key: str, data: bytes, *, append: bool = False) -> int:
        if append:
            # Objects are immutable; appending means read-modify-write. Fine
            # for a log an agent is building, and stated plainly because it is
            # not atomic — two concurrent appends can lose one of them.
            try:
                data = self.read(workspace_id, key) + data
            except FileNotFoundError:
                pass

        self._client.put_object(
            Bucket=self._bucket,
            Key=self._key(workspace_id, key),
            Body=io.BytesIO(data),
            ContentLength=len(data),
        )
        return len(data)

    def exists(self, workspace_id: str, key: str) -> bool:
        from botocore.exceptions import ClientError

        try:
            self._client.head_object(Bucket=self._bucket, Key=self._key(workspace_id, key))
        except ClientError:
            return False
        return True

    def delete(self, workspace_id: str, key: str) -> None:
        self._client.delete_object(Bucket=self._bucket, Key=self._key(workspace_id, key))

    def list(self, workspace_id: str, prefix: str = "") -> list[StoredFile]:
        base = "/".join(
            part
            for part in (self._prefix, _guard_workspace(workspace_id))
            if part
        )
        search = f"{base}/{normalise_key(prefix)}" if prefix.strip() else f"{base}/"

        entries: list[StoredFile] = []
        paginator = self._client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self._bucket, Prefix=search):
            for item in page.get("Contents", []):
                entries.append(
                    StoredFile(
                        key=item["Key"][len(base) + 1 :],
                        size=item["Size"],
                        modified=item["LastModified"].timestamp(),
                    )
                )
        return sorted(entries, key=lambda entry: entry.key)

    def describe(self) -> str:
        return f"s3:{self._bucket}"


@lru_cache(maxsize=1)
def get_storage() -> Storage:
    settings = get_settings()
    if settings.storage_backend.strip().lower() == "s3":
        return S3Storage(settings)
    return LocalStorage()
