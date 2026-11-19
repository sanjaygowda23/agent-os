"""Human-in-the-loop approvals (roadmap Section 7, Section 3 Phase 7).

> Require approval for sensitive actions such as deleting files or sending
> messages.

Since Step 3 a gated tool call has been **refused**, because there was nowhere
to ask. This is that missing half: the run pauses at the tool boundary, a
person decides, and the run continues or the call comes back denied.

The wait happens inside `ToolRegistry.execute`, before the tool runs, so a
tool cannot act and then ask. Nothing about a tool changes to support it —
the gate is in the policy layer where every other Section 7 check already
lives.

The runtime holds no database (ADR 0005), so the approval record is created
and polled through the control plane's internal endpoints.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any

import httpx

from config import Settings, get_settings
from executor.runs import RunHandle

logger = logging.getLogger(__name__)


class ApprovalError(RuntimeError):
    """The approval could not be requested or awaited."""


@dataclass
class ApprovalDecision:
    approved: bool
    status: str
    reason: str | None = None
    decided_by: str | None = None

    @property
    def denial_message(self) -> str:
        if self.status == "expired":
            return "Denied: nobody responded to the approval request in time."
        detail = f" ({self.reason})" if self.reason else ""
        return f"Denied by a human reviewer{detail}."


class ApprovalGate:
    """Creates an approval request and waits for someone to decide it."""

    def __init__(self, settings: Settings | None = None, client: httpx.AsyncClient | None = None):
        self._settings = settings or get_settings()
        self._client = client

    def _headers(self) -> dict[str, str]:
        return {
            "Content-Type": "application/json",
            "X-Internal-Token": self._settings.internal_api_token,
        }

    async def _request(self, method: str, path: str, payload: dict | None = None) -> dict:
        client = self._client or httpx.AsyncClient(timeout=30.0)
        owns_client = self._client is None

        try:
            response = await client.request(
                method,
                f"{self._settings.api_internal_url}{path}",
                headers=self._headers(),
                json=payload,
            )
        except httpx.HTTPError as error:
            raise ApprovalError(f"Could not reach the control plane: {error}") from error
        finally:
            if owns_client:
                await client.aclose()

        if response.status_code >= 400:
            raise ApprovalError(
                f"Approval request failed ({response.status_code}): {response.text[:200]}"
            )

        return response.json()

    async def request(
        self,
        *,
        workspace_id: str,
        run_id: str,
        tool_call_id: str,
        tool_name: str,
        arguments: dict[str, Any],
    ) -> str:
        """Record a pending approval and return its id."""
        payload = await self._request(
            "POST",
            "/internal/approvals",
            {
                "workspaceId": workspace_id,
                "runId": run_id,
                "toolCallId": tool_call_id,
                "toolName": tool_name,
                "arguments": arguments,
                "timeoutSeconds": int(self._settings.approval_timeout_s),
            },
        )
        return payload["approvalId"]

    async def wait(self, approval_id: str, handle: RunHandle | None = None) -> ApprovalDecision:
        """Poll until the approval is decided, or the deadline passes.

        Polling rather than a push: the control plane cannot call back into a
        runtime it does not address, and a decision arriving a second or two
        late costs nothing next to the human who made it.

        With a `handle`, a cancel ends the wait at once by raising
        RunCancelled. Without it, a run paused here could not be stopped for
        up to `approval_timeout_s`.
        """
        deadline = asyncio.get_running_loop().time() + self._settings.approval_timeout_s

        while True:
            if handle is not None:
                handle.raise_if_cancelled()

            payload = await self._request("GET", f"/internal/approvals/{approval_id}")
            status = payload.get("status", "pending")

            if status != "pending":
                return ApprovalDecision(
                    approved=status == "approved",
                    status=status,
                    reason=payload.get("reason"),
                    decided_by=payload.get("decidedBy"),
                )

            if asyncio.get_running_loop().time() >= deadline:
                # Tell the control plane too, so the request stops showing as
                # pending to whoever never got to it.
                try:
                    await self._request("POST", f"/internal/approvals/{approval_id}/expire")
                except ApprovalError:
                    logger.warning("Could not mark approval %s expired", approval_id)

                return ApprovalDecision(approved=False, status="expired")

            if handle is not None:
                await handle.sleep_unless_cancelled(self._settings.approval_poll_interval_s)
            else:
                await asyncio.sleep(self._settings.approval_poll_interval_s)
