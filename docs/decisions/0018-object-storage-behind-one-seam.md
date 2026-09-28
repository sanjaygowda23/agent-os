# 0018 — Object storage behind one seam, keyed the same as the sandbox

- **Status:** Accepted
- **Date:** 2026-09-27
- **Step:** post-9 (Section 8: object storage)

## Context

ADR 0007 put every file tool behind `<TOOLS_DATA_DIR>/<workspace_id>` and said that Section 8's object storage was for generated artifacts, not for an agent doing `file_read("notes.md")`. That reading held while the whole stack was one machine.

It stops holding as soon as it is not. The Python runtime writes a file; the Node API serves it for download. Today they agree only because they resolve the same `TOOLS_DATA_DIR` against the same repository root on the same disk. Put the runtime on its own host, or run two of them behind a queue, and a run's artifact becomes undownloadable — the API looks in a directory that never received it.

Chat attachments make the same point from the other side. A person attaching a CSV needs the bytes somewhere the agent's tools can reach, and "wherever the API happens to be running" is not that place.

## Decision

One storage interface, two backends, chosen by `STORAGE_BACKEND`:

- **`local`** — the ADR 0007 directory. The default, and what the tests run against: no credentials, no network.
- **`s3`** — any S3-compatible bucket. Backblaze B2, Cloudflare R2, MinIO and AWS all work from the same four variables.

Both halves of the stack implement it, because both touch files:

- `services/agent-runtime/tools/storage.py` — `read`, `write`, `exists`, `delete`, `list`. Every file tool goes through it: `file_*`, `data_process`, `browser_screenshot`, `create_artifact`.
- `apps/api/src/services/workspace-storage.ts` — `readArtifact`, `writeWorkspaceFile`, `fileExists`.

**The key is the same on both backends and in both languages.** A file is addressed as `<workspace_id>/<path>`; on the local backend that is a directory, on S3 it is a key prefix. `artifacts.storagePath` in the database stores the workspace-relative part, so a row written under one backend still addresses the right file under the other.

`normalise_key` (Python) and `normaliseKey` (TypeScript) apply the same string rules, and they run *before* either backend sees a key.

## Why

- **Because a bucket has no second chance.** On a filesystem, `..` is caught twice: once on the string, once after `Path.resolve` by a containment check. On S3 there is no resolution step — the key goes out as given, and `ws-1/../ws-2/secret` is a key a bucket will happily store and later serve in a listing of `ws-2`. So `..` is *rejected* rather than resolved away, which is stricter than the filesystem needed and is the point.
- **Because the tenant boundary should not change shape.** ADR 0007 made the workspace boundary physical on disk. A key prefix is the same boundary in the only form a bucket has, and the escape tests cover it directly rather than by analogy.
- **Because tests should not need credentials.** `local` is the default, so the 296 runtime tests and the API suite run with no bucket, no network and no keys.
- **Because the choice is a deployment one.** Switching is four environment variables. No code path, table or tool signature knows which backend is live.

## Alternatives

- **Object storage for artifacts only, filesystem for agent files.** What ADR 0007 assumed. It leaves the runtime and the API coupled to one disk, which is exactly the coupling that breaks first when either is scaled.
- **Presigned URLs, with the browser uploading straight to the bucket.** Fewer bytes through the API. But the API would no longer see what it is storing, `fileExists` collision handling would move to the client, and the local backend — the one every test uses — has no such thing as a presigned URL, so the two backends would stop being interchangeable.
- **A bucket per workspace.** Cleaner isolation on paper. In practice it makes workspace creation an infrastructure operation that can fail, and most providers cap bucket counts well below a plausible tenant count.

## Consequences

- Appending on S3 is read-modify-write, because objects are immutable. Fine for an agent building up a log; it is not atomic, and two concurrent appends can lose one. `file_write(append=true)` is the only caller.
- `file_list` reconstructs directories from key prefixes, since a bucket has none. Both backends go through that same code, so the tool reports the same shape either way.
- `file_search` opens each candidate file, which is a network round trip per file on S3. Bounded by `MAX_SEARCH_SCANNED`.
- `browser_screenshot` captures to memory rather than to a path — Playwright can only write to a local file, and on the S3 backend there is no local file to write to.
- Switching an existing deployment from `local` to `s3` needs the files copied across. Nothing migrates them; the database rows stay valid because they hold keys, not paths.
