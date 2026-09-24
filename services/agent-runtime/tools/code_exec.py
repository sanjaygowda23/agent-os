"""Code execution (roadmap Section 3, Phase 2; Section 7).

Section 7 is unambiguous about how this must work:

> Run code execution in isolated Docker containers with CPU, memory, network
> and time limits.

So this tool does not exec, subprocess or `eval` anything in the runtime
process. It shells out to `docker run` with every limit set explicitly, and
refuses to run at all if Docker is unavailable - degrading to an unsandboxed
fallback would be the one failure mode Section 7 exists to prevent.

See docs/decisions/0008-code-execution-isolation.md.
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import time
from typing import Any

from config import get_settings
from schemas import ToolPermissions
from tools.base import AgentTool, ToolContext, ToolError

logger = logging.getLogger(__name__)

MAX_CODE_CHARS = 50_000

# Grace period over the in-container timeout, so `docker run` is not killed
# before the container's own limit fires and produces a clean message.
DOCKER_GRACE_S = 15


# `docker run` exits 125 when the daemon or the run itself fails before the
# program starts, and 127 when the CLI cannot connect at all.
_DOCKER_FAILURE_CODES = (125, 126, 127)

_DOCKER_FAILURE_MARKERS = (
    "error during connect",
    "cannot connect to the docker daemon",
    "is the docker daemon running",
    "unable to find image",
    "permission denied while trying to connect",
)


def docker_available() -> bool:
    """Whether the CLI is present. Daemon reachability is checked on use."""
    return shutil.which("docker") is not None


def _is_docker_failure(stderr: str) -> bool:
    """Distinguish "the sandbox did not start" from "the program failed"."""
    lowered = stderr.lower()
    return any(marker in lowered for marker in _DOCKER_FAILURE_MARKERS)


def build_command(code: str, settings) -> list[str]:
    """The `docker run` invocation, with every Section 7 limit applied.

    Kept separate from execution so the flags can be asserted in tests without
    Docker being installed.
    """
    return [
        "docker",
        "run",
        "--rm",
        "--interactive",
        # --- Section 7: network limit ---
        f"--network={settings.code_exec_network}",
        # --- Section 7: CPU and memory limits ---
        f"--memory={settings.code_exec_memory}",
        # Equal swap to memory means the container cannot swap past its cap.
        f"--memory-swap={settings.code_exec_memory}",
        f"--cpus={settings.code_exec_cpus}",
        # A fork bomb is a resource exhaustion attack the memory cap misses.
        f"--pids-limit={settings.code_exec_pids_limit}",
        # --- containment ---
        "--read-only",
        "--tmpfs=/tmp:rw,noexec,nosuid,size=64m",
        "--security-opt=no-new-privileges",
        "--cap-drop=ALL",
        "--user=65534:65534",  # nobody
        "--workdir=/tmp",
        settings.code_exec_image,
        # --- Section 7: time limit, enforced inside the container ---
        # The asyncio timeout below is a backstop for a wedged `docker run`;
        # this is what actually bounds the program.
        # SIGTERM first, so a timeout exits a clean 124 and stays
        # distinguishable from an out-of-memory kill, which is also 137.
        # --kill-after escalates if the program ignores SIGTERM.
        "timeout",
        "--kill-after=5",
        str(settings.code_exec_timeout_s),
        "python",
        "-I",  # isolated mode: ignore env vars and user site-packages
        "-",  # read the program from stdin, so no file is mounted in
    ]


class CodeExecutionTool(AgentTool):
    name = "code_execute"
    description = (
        "Run a short Python program in an isolated container with no network "
        "access and return its stdout. Use print() to produce output. "
        "The standard library is available; there is no access to workspace files."
    )
    input_schema = {
        "type": "object",
        "properties": {
            "code": {"type": "string", "description": "Python source to execute."},
        },
        "required": ["code"],
    }
    # Section 7: executing code is not a read operation, whatever the sandbox.
    default_permissions = ToolPermissions(mode="write")
    default_timeout_ms = 60_000

    async def execute(self, input: dict[str, Any], context: ToolContext) -> dict[str, Any]:
        settings = get_settings()

        if not settings.code_exec_enabled:
            raise ToolError("Code execution is disabled on this runtime.")

        code = input.get("code")
        if not isinstance(code, str) or not code.strip():
            raise ToolError("`code` is required.")
        if len(code) > MAX_CODE_CHARS:
            raise ToolError(f"Code exceeds the {MAX_CODE_CHARS} character limit.")

        if not docker_available():
            # Deliberately fatal. Section 7 requires container isolation; there
            # is no acceptable degraded mode.
            raise ToolError(
                "Code execution is unavailable: the Docker CLI is not reachable "
                "from the agent runtime."
            )

        command = build_command(code, settings)

        try:
            process = await asyncio.create_subprocess_exec(
                *command,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except OSError as error:
            raise ToolError(f"Could not start the sandbox: {error}") from error

        # --- Section 7: time limit ---
        started = time.monotonic()

        try:
            stdout, stderr = await asyncio.wait_for(
                process.communicate(code.encode("utf-8")),
                timeout=settings.code_exec_timeout_s + DOCKER_GRACE_S,
            )
        except asyncio.TimeoutError:
            process.kill()
            await process.wait()
            raise ToolError(
                f"Execution timed out after {settings.code_exec_timeout_s}s."
            ) from None

        elapsed_s = time.monotonic() - started

        limit = settings.code_exec_max_output_chars
        out = stdout.decode("utf-8", errors="replace")
        err = stderr.decode("utf-8", errors="replace")
        truncated = len(out) > limit or len(err) > limit

        # The CLI exists but the daemon is not reachable, or the image is
        # missing. Reporting this as the program's own failure would have the
        # model debugging code that never ran.
        if process.returncode in _DOCKER_FAILURE_CODES and _is_docker_failure(err):
            logger.error("Code execution sandbox unavailable: %s", err.strip()[:300])
            raise ToolError(
                "Code execution is unavailable: the container sandbox could not be "
                "started. The code was not run."
            )

        timed_out, note = self._classify(process.returncode, elapsed_s, settings)

        return {
            "exitCode": process.returncode,
            "stdout": out[:limit],
            "stderr": err[:limit],
            "truncated": truncated,
            "timedOut": timed_out,
            "note": note,
        }

    @staticmethod
    def _classify(exit_code: int | None, elapsed_s: float, settings) -> tuple[bool, str | None]:
        """Explain a kill to the model.

        `timeout` exits 124 on SIGTERM. A SIGKILL exit of 137 is ambiguous: it
        is either `timeout` escalating, or the kernel OOM-killing the container
        at its memory cap. Elapsed time separates them - an OOM kill happens
        well before the deadline.
        """
        if exit_code == 124:
            return True, f"Killed after the {settings.code_exec_timeout_s}s time limit."

        if exit_code == 137:
            if elapsed_s >= settings.code_exec_timeout_s * 0.9:
                return True, f"Killed after the {settings.code_exec_timeout_s}s time limit."
            return False, (
                f"Killed before finishing, most likely by exceeding the "
                f"{settings.code_exec_memory} memory limit."
            )

        return False, None
