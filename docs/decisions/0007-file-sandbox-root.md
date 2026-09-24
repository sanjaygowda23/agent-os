# 0007 — File tools are confined to a per-workspace directory

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 3 (Tools)

## Context

Phase 2 requires "File read/write/list/search". Section 7 requires that an agent never gets unrestricted host access. Section 10 makes the workspace the tenant boundary. The roadmap does not say where agent files live.

Section 8 names Cloudflare R2 for object storage, but that is for generated artifacts (Step 8) — an agent doing `file_read("notes.md")` needs a filesystem, not an object store.

## Decision

Every file tool resolves its paths through `services/agent-runtime/tools/sandbox.py`, which confines them to `<TOOLS_DATA_DIR>/<workspace_id>`.

`resolve_path` refuses absolute paths, drive letters, UNC paths and NUL, then resolves symlinks and checks containment with `Path.is_relative_to` rather than a string prefix — so `ws-1-evil` is correctly not inside `ws-1`.

`ToolContext` carries a `workspace_id`, not a path. A tool cannot be handed a root it did not derive from the tenant it is running for.

In Docker, `TOOLS_DATA_DIR` is a **named volume**, not a host bind mount of the repository. A bind mount would put the source tree one `..` bug away from an agent.

## Why

- The workspace segment makes the Section 10 boundary physical: cross-tenant file access requires escaping the sandbox, which the tests cover directly.
- Path containment is the whole security property here, so it lives in one function with one set of tests rather than being re-derived per tool.
- No delete tool exists. Phase 2 lists read/write/list/search, and Section 7 names deleting files as the example of an action needing approval — which is Step 8.

## Consequences

Files are local to whichever runtime instance wrote them, so horizontal scaling needs shared storage. R2 is the obvious destination when Step 8 adds artifacts; until then a single runtime is the deployment assumption, and it is stated in `docs/security.md`.
