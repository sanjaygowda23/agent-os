"""FastAPI entrypoint for the agent runtime (roadmap Section 8).

Two endpoints, matching Phase 1:

    POST /runs              execute a run, streaming its timeline as SSE
    POST /runs/{id}/cancel  cooperative run cancellation

The runtime holds no database connection. It streams events; apps/api persists
them. See docs/decisions/0005-runtime-persistence-boundary.md.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request
from sse_starlette.sse import EventSourceResponse

from auth import InternalTokenMiddleware
from catalog import get_catalog
from config import get_settings
from executor.approvals import ApprovalGate
from executor.loop import execute_run
from executor.runs import RunRegistry
from llm_provider import OpenAICompatibleProvider
from memory.chunking import chunk_text
from memory.embeddings import EmbeddingError, build_embedding_provider
from memory.extraction import ExtractionError, extract
from mcp_manager import McpToolProvider, parse_server_configs
from mcp_tool import McpTool
from memory.store import RetrievalClient
from schemas import (
    EmbedRequest,
    IngestRequest,
    McpDiscoverRequest,
    RunRequest,
    ToolExecuteRequest,
)
from tools.browser import sessions as browser_sessions
from schemas import ToolDefinition
from tools.base import ToolContext
from tools.registry import ToolRegistry, build_default_registry

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("agent-runtime")

runs = RunRegistry()
# Native tools (Section 3 Phase 2). MCP tools are added per run, because
# servers are configured per workspace.
tools = build_default_registry()
mcp_provider = McpToolProvider()


async def registry_for(request: RunRequest) -> ToolRegistry:
    """The tool set for one run: native tools plus this workspace's MCP tools.

    Composed rather than mutated - one workspace's MCP tools must never leak
    into another workspace's run.
    """
    if not request.mcp_servers:
        return tools

    servers = parse_server_configs([server.model_dump() for server in request.mcp_servers])
    discovered = await mcp_provider.tools_for(servers)

    if discovered:
        logger.info(
            "Run %s: %d MCP tool(s) from %d server(s)",
            request.run_id,
            len(discovered),
            len(servers),
        )

    return tools.with_tools(discovered)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    # One pooled client for the process; per-run clients would churn
    # connections on a chatty tool-calling loop.
    app.state.http = httpx.AsyncClient(timeout=settings.llm_request_timeout_s)
    app.state.provider = OpenAICompatibleProvider(settings, client=app.state.http)
    app.state.embeddings = build_embedding_provider(settings)
    app.state.retrieval = RetrievalClient(settings, client=app.state.http)
    app.state.approvals = ApprovalGate(settings, client=app.state.http)
    try:
        yield
    finally:
        await app.state.http.aclose()
        await browser_sessions.close_all()


app = FastAPI(title="agent-os agent runtime", version="0.1.0", lifespan=lifespan)

# Every endpoint but /health requires the shared internal token. See auth.py.
app.add_middleware(InternalTokenMiddleware, token=lambda: get_settings().internal_api_token)


@app.get("/health")
async def health() -> dict[str, object]:
    settings = get_settings()
    return {
        "status": "ok",
        "service": "agent-runtime",
        "llmConfigured": bool(settings.openrouter_api_key),
        "tools": tools.names(),
        "activeRuns": await runs.active_ids(),
        "embeddingProvider": settings.embedding_provider,
        "embeddingModel": settings.embedding_model,
        "browserEnabled": settings.browser_enabled,
        "browserSessions": browser_sessions.active_count(),
    }


@app.get("/tools")
async def tool_catalog() -> dict[str, object]:
    """Every registered tool, in the Section 4 shape.

    The API serves this to the UI so an operator can assign tools and set
    their permissions, timeout and retry policy per agent.
    """
    return {"tools": tools.descriptors()}


@app.post("/mcp/discover")
async def mcp_discover(payload: McpDiscoverRequest) -> dict[str, object]:
    """What these MCP servers currently offer (Section 3 Phase 3).

    Backs both the API's tool catalogue and the UI's "test connection". A
    server that cannot be reached is reported, not raised - one broken server
    must not hide the others.
    """
    servers = parse_server_configs([server.model_dump() for server in payload.servers])
    discoveries = await mcp_provider.discover(servers, use_cache=payload.use_cache)
    by_slug = {server.slug: server for server in servers}

    results = []
    for discovery in discoveries:
        server = by_slug[discovery.slug]
        results.append(
            {
                "slug": discovery.slug,
                "name": discovery.name,
                "ok": discovery.ok,
                "error": discovery.error,
                "toolCount": len(discovery.tools),
                "tools": [
                    McpTool(server, spec).descriptor() for spec in discovery.tools
                ],
            }
        )

    return {"servers": results}


@app.post("/tools/execute")
async def execute_tool(payload: ToolExecuteRequest) -> dict[str, object]:
    """Execute one tool directly (Section 3 Phase 8: workflow `tool` nodes).

    Goes through the same registry as a model-initiated call, so the Section 7
    timeout, retry and mode checks all still apply. Approval-gated tools are
    refused here: a workflow that needs a human decision should use an
    `approval` node, where the pause is visible in the graph.
    """
    tool = tools.get(payload.tool_name)
    if tool is None:
        raise HTTPException(status_code=404, detail=f"Unknown tool: {payload.tool_name}")

    if tool.default_permissions.requires_approval:
        raise HTTPException(
            status_code=400,
            detail=(
                f"'{payload.tool_name}' requires approval. Put an approval node "
                "before it in the workflow instead."
            ),
        )

    definition = ToolDefinition(
        name=tool.name,
        description=tool.description,
        input_schema=tool.input_schema,
        permissions=tool.default_permissions,
        timeout_ms=tool.default_timeout_ms,
        retry_policy=tool.default_retry_policy,
    )

    result = await tools.execute(
        definition=definition,
        arguments=payload.arguments,
        context=ToolContext(
            run_id=payload.run_id,
            workspace_id=payload.workspace_id,
            agent_id="",
            iteration=0,
        ),
    )

    return {"ok": result.ok, "result": result.result, "error": result.error}


@app.get("/models")
async def models() -> dict[str, object]:
    """The catalog, so the API never hardcodes a model list."""
    catalog = get_catalog()
    return {
        "defaultModel": catalog.default_model,
        "models": [
            {
                "id": model.id,
                "label": model.label,
                "contextWindow": model.context_window,
                "supportsTools": model.supports_tools,
            }
            for model in catalog.models.values()
        ],
    }


@app.post("/runs")
async def start_run(payload: RunRequest, request: Request) -> EventSourceResponse:
    """Execute a run, streaming the Section 5 loop as it happens."""
    try:
        handle = await runs.start(payload.run_id)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error

    # Discovery happens before the stream opens: a failure here should be an
    # HTTP error, not a half-streamed run.
    run_registry = await registry_for(payload)

    async def stream() -> AsyncIterator[dict[str, str]]:
        try:
            async for event in execute_run(
                payload,
                provider=request.app.state.provider,
                registry=run_registry,
                handle=handle,
                embeddings=request.app.state.embeddings,
                retrieval=request.app.state.retrieval,
                approvals=request.app.state.approvals,
            ):
                # The client disconnecting is a cancel in everything but name.
                if await request.is_disconnected():
                    handle.cancel()

                yield {
                    "event": event.type,
                    "id": str(event.seq),
                    "data": event.model_dump_json(),
                }
        finally:
            await runs.finish(payload.run_id)
            # A run that opened a page must not leak a Chromium process,
            # however it ended.
            await browser_sessions.close(payload.run_id)

    return EventSourceResponse(stream())


@app.post("/ingest")
async def ingest_document(payload: IngestRequest, request: Request) -> dict[str, object]:
    """Extract, clean, chunk and embed one uploaded document.

    Section 3 Phase 4's ingestion pipeline. The runtime does the work because
    the extraction and embedding libraries are Python; it returns the chunks
    and `apps/api` writes them, so the API remains the only database writer
    (decisions/0005).
    """
    import base64

    try:
        data = base64.b64decode(payload.content_base64, validate=True)
    except Exception as error:
        raise HTTPException(status_code=400, detail=f"Invalid base64 payload: {error}") from error

    try:
        document = extract(data, payload.filename, payload.mime_type)
    except ExtractionError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    chunks = chunk_text(
        document.text,
        chunk_chars=payload.chunk_chars,
        overlap_chars=payload.overlap_chars,
    )

    if not chunks:
        raise HTTPException(status_code=422, detail="The document produced no chunks.")

    embeddings = request.app.state.embeddings

    try:
        vectors = await embeddings.embed([chunk.content for chunk in chunks])
    except EmbeddingError as error:
        # 503, not 500: the document is fine, the embedding backend is not, so
        # the upload is worth retrying.
        raise HTTPException(status_code=503, detail=str(error)) from error

    return {
        "sourceType": document.source_type,
        "textChars": len(document.text),
        "metadata": document.metadata,
        "chunks": [
            {
                "ordinal": chunk.ordinal,
                "content": chunk.content,
                "tokenEstimate": chunk.token_estimate,
                "embedding": vector,
            }
            for chunk, vector in zip(chunks, vectors)
        ],
    }


@app.post("/embeddings")
async def embed(payload: EmbedRequest, request: Request) -> dict[str, object]:
    """Embed arbitrary text.

    Used by the API for episodic memory, so there is still exactly one
    embedding implementation in the system.
    """
    try:
        vectors = await request.app.state.embeddings.embed(payload.texts)
    except EmbeddingError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error

    return {"embeddings": vectors, "dimension": request.app.state.embeddings.dimension}


@app.post("/runs/{run_id}/cancel")
async def cancel_run(run_id: str) -> dict[str, object]:
    """Phase 1: run cancellation.

    Cooperative - the loop notices at its next checkpoint and emits
    `run_cancelled`, so the timeline records how far it got.
    """
    cancelled = await runs.cancel(run_id)
    if not cancelled:
        raise HTTPException(status_code=404, detail=f"Run {run_id} is not in flight.")
    return {"runId": run_id, "cancelling": True}


if __name__ == "__main__":
    import uvicorn

    settings = get_settings()
    uvicorn.run(
        "main:app",
        host=settings.agent_runtime_host,
        port=settings.agent_runtime_port,
        reload=True,
    )
