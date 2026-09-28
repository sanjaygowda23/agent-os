# Security

Source of truth: roadmap Section 7.

## The five rules (Section 7)

1. Separate read operations from destructive/write operations.
2. Require approval for sensitive actions such as deleting files or sending messages.
3. Run code execution in isolated Docker containers with CPU, memory, network and time limits.
4. Apply tool-level allow/deny policies.
5. Never expose unrestricted host access to an agent.

This document records what is enforced and what each remaining step must add.

## Enforced now (Step 3 — Tools)

Most of Section 7 lands here, because it is about what tools may do.

### Rule 1 — read vs. destructive/write

Every tool declares a mode. `file_write` and `code_execute` declare `write`; everything else declares `read`. An operator may *tighten* a tool's policy per agent but may not declare a write tool read-only — `tools/registry.py` refuses the call, `packages/tool-sdk` mirrors the check so the UI refuses first, and the API refuses to store it.

### Rule 2 — approval for sensitive actions

Fully implemented as of Step 8. A gated call pauses in `ToolRegistry.execute` **before the tool runs**, a person approves or denies it, and the run continues or the call returns denied.

The gate is in the policy layer, not in any tool, so there is no path from a gated definition to `tool.execute` that skips it — and it applies identically to native tools, MCP tools and delegation.

Decisions bind to the `tool_call_id`, so approving one call cannot authorise another. Deciding is conditional on the request still being pending, so two reviewers racing cannot both decide it. Requests expire, so a paused run cannot hold a worker slot indefinitely. **If no approver is reachable the call is refused** — "nobody could be asked" is not approval.

There is deliberately **no file delete tool**. Section 7 names deleting files as its example of an action needing approval, and Phase 2 lists only read/write/list/search.

### Rule 3 — sandboxed code execution

`code_execute` shells out to `docker run` with `--network=none`, `--memory`, `--cpus`, `--pids-limit`, an in-container `timeout`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges` and `--user=65534:65534`. No volume is mounted; the program arrives on stdin.

**If Docker is unreachable the tool fails.** There is no unsandboxed fallback — see ADR 0008, which also records what was verified live.

### Rule 4 — tool-level allow/deny

`agent_tools` is an allowlist. Only tools assigned to an agent *and* enabled are advertised to the model, and the registry refuses anything else even if the model invents it.

### Rule 5 — no unrestricted host access

Two places this could leak, both closed:

- **Files.** Every file tool resolves through `tools/storage.py`, which validates the key and then hands it to whichever backend is configured. Absolute paths, drive letters, UNC paths and `..` are refused on the string, before either backend sees them; on the local backend `tools/sandbox.py` then re-checks containment after symlinks with `Path.is_relative_to`, not a string prefix. On S3 the workspace is a `<workspace_id>/` key prefix and there is no second check — which is why `..` is rejected outright rather than resolved away, since a bucket would store `ws-1/../ws-2/secret` as written. Either way the workspace segment makes the Section 10 tenant boundary physical. ADR 0007, ADR 0018.
- **Chat attachments** land in the same per-workspace file area under `uploads/`, through the same key validation. The filename is reduced to `[\w.- ]` and the basename only, and a name already in use gets a numeric suffix rather than overwriting what is there.
- **Network.** `url_fetch` is an SSRF surface: a URL from a model is untrusted input. Only `http`/`https` are allowed, the hostname is resolved and **every** returned address checked against private, loopback, link-local (including `169.254.169.254`), multicast and reserved ranges — and re-checked on every redirect, since an allowed URL redirecting to `127.0.0.1` is the standard bypass.

The calculator parses an AST with an allowlist of node types rather than calling `eval`, which would otherwise be arbitrary code execution inside the runtime process.

### Internal retrieval endpoints (Step 4)

`/internal/search/*` and `/internal/memories` are called by the agent runtime, carry **no user session**, and are authorised by `INTERNAL_API_TOKEN` compared in constant time. An unset token makes them refuse every request rather than allow every request.

They take a `workspaceId` and scope every query by it, so the Section 10 boundary applies to retrieval exactly as to any other read. **They must not be exposed publicly** — in Docker they are reachable only on the compose network.

### MCP servers are untrusted (Step 5)

An MCP server is external code reached through a trusted-looking interface, and it widens the attack surface in two ways.

**Configuration is privileged.** A `stdio` server spawns a process on the agent runtime host with operator-supplied command, args and env — arbitrary code execution by design. Adding or editing an integration therefore requires the `admin` role.

**Server text reaches the model.** A server's tool *descriptions* go into the prompt and its results come back as tool results. If a server is hostile or compromised, both are attacker-controlled text — a prompt-injection surface native tools do not have. The mitigation is the `agent_tools` allowlist: a discovered tool is only offered to a model once an operator has assigned it, and Section 7's mode and approval checks apply to it exactly as to a native tool.

**Credentials** live in `config.env` / `config.headers`. They are redacted on the way out, so the UI can edit them without receiving them back — but they are **not encrypted at rest**. Anyone with database access can read them.

### The browser is the widest capability (Step 7)

It reaches anything the runtime can reach and executes untrusted JavaScript, so it is bounded three ways.

**Navigation** is checked against the `url_fetch` private-address policy *and* a domain allow/deny list, on the requested URL and again on wherever a click lands. `file://` is refused outright.

**Effect** follows Section 7's split by what it does to the remote system: opening, extracting and screenshotting are reads; clicking and typing are **writes**.

**Lifetime** is tied to the run, not to the agent — the session is closed when the run's stream ends however it ended, with an idle reclaim and a concurrency cap behind that.

Two things to know about the containment. Chromium runs with `--no-sandbox`, because its own sandbox does not work in an unprivileged container: the container and the navigation policy are what contain it, and that layer is genuinely absent. And a rendered page's text enters the model's prompt, so a hostile page is a prompt-injection surface exactly as an MCP server is — the `agent_tools` allowlist is the mitigation.

### Known weakness

The runtime container mounts the host Docker socket so it can start sandbox containers. **That is effectively root on the host.** It is acceptable for the local/single-VPS target in Section 13, and is the first thing to change in a real deployment: rootless Docker, a socket proxy limited to `container create/start`, or gVisor/Firecracker.

Workspace files live on the runtime's own disk, so more than one runtime instance needs shared storage before file tools behave consistently.

## Enforced since Step 1 — Foundation

### Tenant isolation

`workspaces` is the multi-tenant boundary (Section 10). Enforcement lives in `apps/api/src/plugins/workspace-scope.ts`:

- The active workspace comes from the `x-workspace-id` header and is only accepted after a `workspace_members` join against the signed-in user.
- A non-member gets **404, not 403**: workspace existence is tenant information.
- Handlers scope every query by `request.workspace.id`. A workspace id in a request body is never trusted.

### Roles

`viewer < member < admin < owner`, checked by `requireRole()`. The `workspace_members.role` CHECK constraint is the database-level mirror of the same list.

Currently: reading a workspace needs membership; adding or changing members needs `admin`; deleting a workspace needs `owner` **and** a matching `workspaces.owner_id`. The owner's own membership row cannot be demoted or removed, so a workspace cannot be orphaned.

### Sessions

Better Auth (Section 8), email + password only — Section 14 rules out enterprise SSO. Cookies are `sameSite: lax`, and `secure` in production. CORS admits only `WEB_URL`, with credentials.

### Secrets

Everything is read through `packages/config`, which fails fast on a missing or short `BETTER_AUTH_SECRET`. No credential is hardcoded; `.env` is gitignored.

## Owed by later steps

| Owed | Step |
|---|---|
| The human-in-the-loop approval round-trip (tools are refused until then) | 8 |
| MCP tools entering through the same policy path as native tools | 5 |
| Browser tool under controlled permissions | 7 |
| Replacing the Docker socket mount with a rootless daemon or socket proxy | deployment |
| Network-level isolation of `/internal/*` (currently token-only) | deployment |
| Encrypting MCP server credentials at rest | deployment |
| Restoring a Chromium-level sandbox (needs a privileged or gVisor runtime) | deployment |
