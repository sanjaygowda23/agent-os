"""In-flight run tracking, which is what makes run cancellation possible
(roadmap Section 3, Phase 1: "Run cancellation").

Cancellation is cooperative: `POST /runs/{id}/cancel` sets an event, and the
loop checks it between steps. That is why it can stop cleanly mid-run and still
emit a `run_cancelled` event, rather than the connection simply dropping.

State is per-process and in-memory. Step 8 moves execution behind BullMQ and a
worker, at which point cancellation becomes a queue concern; until then, one
runtime process owns every run it is streaming.
"""

from __future__ import annotations

import asyncio


class RunCancelled(Exception):
    """Raised inside the loop when a cancel has been requested."""


class RunHandle:
    def __init__(self, run_id: str) -> None:
        self.run_id = run_id
        self._cancelled = asyncio.Event()

    def cancel(self) -> None:
        self._cancelled.set()

    @property
    def is_cancelled(self) -> bool:
        return self._cancelled.is_set()

    def raise_if_cancelled(self) -> None:
        if self.is_cancelled:
            raise RunCancelled(self.run_id)

    async def sleep_unless_cancelled(self, seconds: float) -> None:
        """Sleep, but wake at once and raise RunCancelled if a cancel arrives.

        For waits that would otherwise only notice a cancel when they end,
        such as polling for an approval for up to fifteen minutes.
        """
        try:
            await asyncio.wait_for(self._cancelled.wait(), timeout=seconds)
        except asyncio.TimeoutError:
            return
        raise RunCancelled(self.run_id)


class RunRegistry:
    """Tracks runs currently streaming from this process."""

    def __init__(self) -> None:
        self._runs: dict[str, RunHandle] = {}
        self._lock = asyncio.Lock()

    async def start(self, run_id: str) -> RunHandle:
        async with self._lock:
            if run_id in self._runs:
                raise ValueError(f"Run {run_id} is already in flight.")
            handle = RunHandle(run_id)
            self._runs[run_id] = handle
            return handle

    async def finish(self, run_id: str) -> None:
        async with self._lock:
            self._runs.pop(run_id, None)

    async def cancel(self, run_id: str) -> bool:
        """Request cancellation. False when the run is unknown to this process."""
        async with self._lock:
            handle = self._runs.get(run_id)

        if handle is None:
            return False

        handle.cancel()
        return True

    async def active_ids(self) -> list[str]:
        async with self._lock:
            return sorted(self._runs)
