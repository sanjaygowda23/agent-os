"""Caller authentication for the runtime's HTTP endpoints.

The runtime used to trust whoever reached it. Its endpoints start runs that
spend money on LLM calls, execute tools, and launch processes for stdio MCP
servers, so anyone who could reach port 8000 could do all of that.

Every request must now carry the same shared secret the runtime already sends
to the API (`X-Internal-Token`, INTERNAL_API_TOKEN). The rules mirror the
API's `requireInternalToken`:

- token not configured -> 503, never "everyone is allowed"
- token missing or wrong -> 401

It is an ASGI middleware with an allowlist rather than a per-route dependency,
so a route added later is protected without anyone remembering to protect it.
Pure ASGI rather than Starlette's BaseHTTPMiddleware, so the SSE stream from
`POST /runs` passes through untouched.
"""

from __future__ import annotations

import hmac
import json
import logging
from collections.abc import Awaitable, Callable
from typing import Any

logger = logging.getLogger(__name__)

TOKEN_HEADER = b"x-internal-token"

# Liveness only: reveals nothing and starts nothing, and Docker's healthcheck
# calls it without credentials.
OPEN_PATHS = frozenset({"/health"})

Scope = dict[str, Any]
Receive = Callable[[], Awaitable[dict[str, Any]]]
Send = Callable[[dict[str, Any]], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]


def tokens_match(provided: str, expected: str) -> bool:
    """Constant-time comparison, so the token cannot be guessed by timing."""
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


class InternalTokenMiddleware:
    def __init__(self, app: ASGIApp, token: Callable[[], str]) -> None:
        self._app = app
        # A callable rather than a value, so a test can change the setting.
        self._token = token

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("path") in OPEN_PATHS:
            await self._app(scope, receive, send)
            return

        expected = self._token()

        if not expected:
            logger.error("INTERNAL_API_TOKEN is not set; refusing %s", scope.get("path"))
            await _reply(
                send,
                503,
                "internal_auth_unconfigured",
                "The runtime refuses requests because INTERNAL_API_TOKEN is not set.",
            )
            return

        provided = next(
            (value.decode("latin-1") for name, value in scope.get("headers", []) if name == TOKEN_HEADER),
            "",
        )

        if not provided or not tokens_match(provided, expected):
            await _reply(send, 401, "unauthorised", "Invalid internal token.")
            return

        await self._app(scope, receive, send)


async def _reply(send: Send, status: int, code: str, message: str) -> None:
    body = json.dumps({"error": {"code": code, "message": message}}).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})
