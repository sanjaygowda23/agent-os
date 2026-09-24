# 0008 — Code execution shells out to `docker run`, with no fallback

- **Status:** Accepted
- **Date:** 2026-09-23
- **Step:** 3 (Tools)

## Context

Section 7 states the requirement exactly:

> Run code execution in isolated Docker containers with CPU, memory, network and time limits.

The roadmap does not say how the runtime should drive Docker.

## Decision

`tools/code_exec.py` builds a `docker run` command and executes it as a subprocess. No Docker SDK, no in-process execution, no `exec`/`eval` anywhere in the runtime.

Every limit is explicit:

| Flag | Section 7 requirement |
|---|---|
| `--network=none` | network limit |
| `--memory` / `--memory-swap` | memory limit (equal swap, so it cannot swap past the cap) |
| `--cpus` | CPU limit |
| `timeout --kill-after=5 N` | time limit, enforced inside the container |
| `--pids-limit` | fork-bomb containment |
| `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--user=65534:65534` | containment |

No volume is mounted, and the program arrives on stdin — executed code cannot reach the workspace file sandbox.

**If Docker is unreachable, the tool fails.** There is no unsandboxed fallback. That failure mode is the exact thing Section 7 exists to prevent, and a fallback would make the security property depend on deployment luck.

## Why `docker run` over the SDK

- The flags are the security contract. As a literal argument list they can be asserted in tests without Docker installed, and read at a glance in review.
- One less dependency, and no risk of an SDK default quietly differing from what was intended.

## Verified

Checked live against a running daemon, not only asserted in tests: network unreachable from inside; `/repo` not visible; root filesystem read-only; uid 65534; a 60s program killed at the 5s limit (exit 124); a 1 GB allocation killed at the 256 MB cap.

## Consequences

- **The runtime container mounts the host Docker socket.** That is effectively root on the host: anything that can talk to the socket can start a privileged container. Acceptable for the local/single-VPS deployment Section 13 targets, and called out in `docs/security.md`. A hardened deployment wants a rootless daemon, a socket proxy restricted to `container create/start`, or gVisor/Firecracker.
- 124 (SIGTERM from `timeout`) and 137 (SIGKILL) are both possible kill codes, and a kernel OOM kill is also 137. The tool disambiguates by elapsed time so the model is told whether it ran out of time or memory — reporting one as the other sends it debugging the wrong thing.
- Only the standard library is available; there is no package installation step.
