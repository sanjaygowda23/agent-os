# 0014 — Browser sessions are per run, and navigation is policed twice

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 7 (Browser agent)

## Context

Section 3 Phase 5 asks for a Playwright browser tool with open, click, type, extract and screenshot, and "browser task execution with **controlled permissions**". Section 7 adds that an agent must never get unrestricted host access.

A browser is the widest capability in the project. It reaches anything the runtime can reach, it renders and executes untrusted JavaScript, and clicking is an action on someone else's system. Three questions had to be answered concretely: where it may go, what it may do, and how long it lives.

## Where it may go

Two checks, both applied on **every** navigation:

1. **The `url_fetch` private-address policy**, reused rather than reimplemented. No loopback, no RFC1918, no link-local (including `169.254.169.254`), and only `http`/`https` — `file://` would hand the agent the runtime's filesystem. A browser must not be a way around a control that already exists for HTTP fetching.
2. **A domain allow/deny list** (`BROWSER_ALLOWED_DOMAINS` / `BROWSER_BLOCKED_DOMAINS`), which is Section 7's tool-level allow/deny applied to navigation. Matching is exact-host-or-subdomain, so `notexample.com` does not satisfy an entry of `example.com`. Deny beats allow.

Both are re-checked **after** a click or a form submission that navigates. A permitted page can redirect anywhere, and that is the standard bypass.

## What it may do

Section 7 separates read from destructive/write, and the split here is about effect on the remote system, not about the local process:

| Tool | Mode | Why |
|---|---|---|
| `browser_open`, `browser_extract`, `browser_screenshot` | read | observing a page |
| `browser_click`, `browser_type` | **write** | a click submits forms and triggers actions; typing is how credentials and form data reach a remote system |

Screenshots are written into the Step 3 workspace sandbox and returned as a path. Returning base64 would put a megabyte of image into the model's context for no benefit, and the filename goes through `resolve_path`, so a crafted name cannot escape the workspace.

## How long it lives

One page per run, in its own browser context — so one run's cookies, storage and session are never visible to another.

Closing is driven by the **run's lifecycle**, not by the agent remembering to close: `main.py` tears the session down when the run's stream ends, whatever the outcome. A run that opens a page and then fails would otherwise leak a Chromium process. On top of that there is an idle reclaim and a cap on concurrent sessions, since each one is a real browser.

## Consequences

- **The runtime image grows by roughly 400MB** — Chromium plus its system libraries. That is the cost of Section 8 naming Playwright, and it is the single largest contributor to the image size.
- Chromium needs more than Docker's default 64MB `/dev/shm`, so the service sets `shm_size: 1gb`. Without it, pages crash in ways that look like application bugs.
- `--no-sandbox` is passed because Chromium's own sandbox does not work in an unprivileged container. The containment that matters here is the container and the navigation policy, not Chromium's internal sandbox — but it is worth being explicit that one layer is absent.
- A page renders and executes untrusted JavaScript, and its text goes into the model's prompt. That is the same prompt-injection surface as MCP tool descriptions (ADR 0012), and the same mitigation applies: the browser tools are only offered to an agent an operator has assigned them to.
- `browser_extract` reads `value` from the live DOM property rather than the HTML attribute. After typing into a field the attribute still holds the original markup, so an agent that types and reads back would otherwise see nothing and conclude its typing had failed. The end-to-end test caught this.
