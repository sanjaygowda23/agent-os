"""The runtime's endpoints require the internal token (all but /health).

Before this, anyone who could reach port 8000 could start runs, execute
tools, or register a stdio MCP server, which launches a process.
"""

from __future__ import annotations

import httpx
import pytest
from fastapi import FastAPI
from fastapi.responses import StreamingResponse

from auth import InternalTokenMiddleware

TOKEN = "s3cret-token"


def build(token: str = TOKEN) -> httpx.AsyncClient:
    app = FastAPI()

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/tools")
    async def tools():
        return {"tools": []}

    @app.post("/runs")
    async def runs():
        async def stream():
            yield b"data: one\n\n"
            yield b"data: two\n\n"

        return StreamingResponse(stream(), media_type="text/event-stream")

    app.add_middleware(InternalTokenMiddleware, token=lambda: token)
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://runtime")


async def test_health_needs_no_token():
    async with build() as client:
        response = await client.get("/health")

    assert response.status_code == 200


@pytest.mark.parametrize("headers", [{}, {"X-Internal-Token": "wrong"}, {"X-Internal-Token": ""}])
async def test_a_missing_or_wrong_token_is_refused(headers):
    async with build() as client:
        response = await client.get("/tools", headers=headers)

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorised"


async def test_the_right_token_is_let_through():
    async with build() as client:
        response = await client.get("/tools", headers={"X-Internal-Token": TOKEN})

    assert response.status_code == 200
    assert response.json() == {"tools": []}


async def test_an_unset_token_refuses_everything_rather_than_allowing_it():
    async with build(token="") as client:
        anonymous = await client.get("/tools")
        empty = await client.get("/tools", headers={"X-Internal-Token": ""})

    assert anonymous.status_code == 503
    assert empty.status_code == 503
    assert anonymous.json()["error"]["code"] == "internal_auth_unconfigured"


async def test_a_streamed_response_passes_through_intact():
    async with build() as client:
        response = await client.post("/runs", headers={"X-Internal-Token": TOKEN})

    assert response.status_code == 200
    assert response.text == "data: one\n\ndata: two\n\n"


async def test_a_streamed_route_is_refused_without_the_token():
    async with build() as client:
        response = await client.post("/runs")

    assert response.status_code == 401


def test_every_real_route_but_health_is_protected():
    # The middleware protects by default; this pins that /health is the only
    # exception, so widening the allowlist has to be a deliberate change.
    import main
    from auth import OPEN_PATHS

    assert OPEN_PATHS == frozenset({"/health"})
    assert any(m.cls is InternalTokenMiddleware for m in main.app.user_middleware)
