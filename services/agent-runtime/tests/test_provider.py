"""Tests for the OpenAI-compatible provider (roadmap Section 8).

The loop tests use a scripted provider, which skips the wire format entirely.
These cover the part that actually parses it: SSE framing, tool-call fragments
split across chunks, usage reporting, error handling, and which gateway a
given model is routed to.
"""

from __future__ import annotations

import json

import httpx
import pytest

from config import Settings
from llm_provider import CompletionResult, ContentDelta, LLMError, OpenAICompatibleProvider
from schemas import AgentConfig, Message, ToolCall, ToolDefinition


def settings() -> Settings:
    return Settings(openrouter_api_key="test-key", llm_base_url="https://example.test/v1")


def agent() -> AgentConfig:
    return AgentConfig(id="a", name="A", model="openai/gpt-4o-mini")


def sse(chunks: list[dict]) -> str:
    body = "".join(f"data: {json.dumps(chunk)}\n\n" for chunk in chunks)
    return body + "data: [DONE]\n\n"


async def no_wait(_seconds: float) -> None:
    return None


def provider_for(body: str, status: int = 200) -> OpenAICompatibleProvider:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, text=body, headers={"content-type": "text/event-stream"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleProvider(settings(), client=client, sleep=no_wait)


def provider_for_sequence(
    responses: list[tuple[int, str]],
    waits: list[float] | None = None,
    **overrides,
) -> tuple[OpenAICompatibleProvider, list[int]]:
    """A provider whose gateway answers each request with the next response.

    Returns the provider and a list that fills with each request's position,
    so a test can say how many attempts were made.
    """
    calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(len(calls))
        status, body = responses[min(len(calls) - 1, len(responses) - 1)]
        return httpx.Response(status, text=body, headers={"content-type": "text/event-stream"})

    async def record_wait(seconds: float) -> None:
        if waits is not None:
            waits.append(seconds)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    provider = OpenAICompatibleProvider(
        Settings(openrouter_api_key="test-key", llm_base_url="https://example.test/v1", **overrides),
        client=client,
        sleep=record_wait,
    )
    return provider, calls


async def drain(provider: OpenAICompatibleProvider, tools: list[ToolDefinition] | None = None):
    items = []
    async for item in provider.stream_chat(
        agent=agent(),
        messages=[Message(role="user", content="hello")],
        tools=tools or [],
    ):
        items.append(item)
    return items


# ---------------------------------------------------------------------------
# Content streaming
# ---------------------------------------------------------------------------


async def test_streams_content_and_reports_usage():
    body = sse(
        [
            {"choices": [{"delta": {"content": "Hello"}}]},
            {"choices": [{"delta": {"content": " world"}}]},
            {"choices": [{"delta": {}, "finish_reason": "stop"}]},
            {"choices": [], "usage": {"prompt_tokens": 12, "completion_tokens": 3}},
        ]
    )

    items = await drain(provider_for(body))
    deltas = [item for item in items if isinstance(item, ContentDelta)]
    final = items[-1]

    assert [delta.text for delta in deltas] == ["Hello", " world"]
    assert isinstance(final, CompletionResult)
    assert final.content == "Hello world"
    assert final.prompt_tokens == 12
    assert final.completion_tokens == 3
    assert final.usage_estimated is False
    assert final.finish_reason == "stop"


async def test_falls_back_to_estimated_usage():
    body = sse([{"choices": [{"delta": {"content": "hi"}, "finish_reason": "stop"}]}])

    final = (await drain(provider_for(body)))[-1]

    assert final.usage_estimated is True
    assert final.prompt_tokens > 0
    assert final.completion_tokens > 0


async def test_ignores_unparseable_frames():
    body = "data: not json\n\n" + sse([{"choices": [{"delta": {"content": "ok"}}]}])

    final = (await drain(provider_for(body)))[-1]

    assert final.content == "ok"


# ---------------------------------------------------------------------------
# Tool calls - reassembled from fragments
# ---------------------------------------------------------------------------


async def test_reassembles_tool_call_split_across_chunks():
    body = sse(
        [
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call_abc",
                                    "function": {"name": "search", "arguments": ""},
                                }
                            ]
                        }
                    }
                ]
            },
            {
                "choices": [
                    {"delta": {"tool_calls": [{"index": 0, "function": {"arguments": '{"q":'}}]}}
                ]
            },
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [{"index": 0, "function": {"arguments": '"agents"}'}}]
                        },
                        "finish_reason": "tool_calls",
                    }
                ]
            },
        ]
    )

    final = (await drain(provider_for(body)))[-1]

    assert len(final.tool_calls) == 1
    call = final.tool_calls[0]
    assert call.id == "call_abc"
    assert call.name == "search"
    assert call.arguments == {"q": "agents"}


async def test_handles_parallel_tool_calls():
    body = sse(
        [
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "c0",
                                    "function": {"name": "alpha", "arguments": "{}"},
                                },
                                {
                                    "index": 1,
                                    "id": "c1",
                                    "function": {"name": "beta", "arguments": '{"n":2}'},
                                },
                            ]
                        },
                        "finish_reason": "tool_calls",
                    }
                ]
            }
        ]
    )

    final = (await drain(provider_for(body)))[-1]

    assert [call.name for call in final.tool_calls] == ["alpha", "beta"]
    assert final.tool_calls[1].arguments == {"n": 2}


async def test_malformed_arguments_do_not_crash_the_stream():
    body = sse(
        [
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "c0",
                                    "function": {"name": "x", "arguments": "{oops"},
                                }
                            ]
                        },
                        "finish_reason": "tool_calls",
                    }
                ]
            }
        ]
    )

    final = (await drain(provider_for(body)))[-1]

    # Surfaced to the loop, which reports it to the model as a tool error.
    assert final.tool_calls[0].arguments == {"__malformed_arguments__": "{oops"}


# ---------------------------------------------------------------------------
# Request shape and failures
# ---------------------------------------------------------------------------


async def test_sends_tools_in_the_section_4_shape():
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content))
        return httpx.Response(200, text=sse([{"choices": [{"delta": {"content": "ok"}}]}]))

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    provider = OpenAICompatibleProvider(settings(), client=client)

    tool = ToolDefinition(
        name="search",
        description="Search the web",
        input_schema={"type": "object", "properties": {"q": {"type": "string"}}},
    )
    await drain(provider, tools=[tool])

    assert captured["model"] == "openai/gpt-4o-mini"
    assert captured["stream"] is True
    assert captured["tool_choice"] == "auto"

    function = captured["tools"][0]["function"]
    assert function["name"] == "search"
    assert function["description"] == "Search the web"
    assert function["parameters"]["properties"]["q"]["type"] == "string"


async def test_omits_tools_when_there_are_none():
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content))
        return httpx.Response(200, text=sse([{"choices": [{"delta": {"content": "ok"}}]}]))

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    await drain(OpenAICompatibleProvider(settings(), client=client))

    assert "tools" not in captured


async def test_tool_result_messages_use_the_tool_role():
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content))
        return httpx.Response(200, text=sse([{"choices": [{"delta": {"content": "ok"}}]}]))

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    provider = OpenAICompatibleProvider(settings(), client=client)

    messages = [
        Message(role="user", content="find it"),
        Message(role="tool", content='{"found":true}', tool_call_id="c0", name="search"),
    ]
    async for _ in provider.stream_chat(agent=agent(), messages=messages, tools=[]):
        pass

    tool_message = captured["messages"][-1]
    assert tool_message["role"] == "tool"
    assert tool_message["tool_call_id"] == "c0"


async def test_http_error_becomes_llm_error():
    provider = provider_for('{"error":"rate limited"}', status=429)

    with pytest.raises(LLMError) as caught:
        await drain(provider)

    assert "429" in str(caught.value)


# --- Retries: rate limits, a flaky gateway, an empty reply -------------------

REPLY = sse(
    [
        {"choices": [{"delta": {"content": "ok"}}]},
        {"choices": [{"delta": {}, "finish_reason": "stop"}]},
    ]
)
EMPTY = sse([{"choices": [{"delta": {}, "finish_reason": "stop"}]}])
GROQ_429 = (
    '{"error":{"message":"Rate limit reached for model `qwen/qwen3.8-27b` on tokens per '
    'minute (TPM): Limit 7000, Used 5016, Requested 3312. Please try again in 11.382s."}}'
)


async def test_a_rate_limit_waits_as_asked_then_succeeds():
    waits: list[float] = []
    provider, calls = provider_for_sequence([(429, GROQ_429), (200, REPLY)], waits)

    items = await drain(provider)

    assert len(calls) == 2
    assert items[-1].content == "ok"
    # The body's hint, plus a little margin.
    assert waits == [pytest.approx(11.882)]


async def test_retry_after_header_wins_over_the_body():
    waits: list[float] = []
    calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        if len(calls) == 1:
            return httpx.Response(429, text=GROQ_429, headers={"retry-after": "3"})
        return httpx.Response(200, text=REPLY, headers={"content-type": "text/event-stream"})

    async def record(seconds: float) -> None:
        waits.append(seconds)

    provider = OpenAICompatibleProvider(
        settings(), client=httpx.AsyncClient(transport=httpx.MockTransport(handler)), sleep=record
    )

    await drain(provider)

    assert waits == [3.5]


async def test_a_wait_beyond_the_ceiling_fails_at_once():
    # Google's daily quota says "retry in 56s": waiting would only fail later.
    daily = '{"error":{"message":"Quota exceeded ... limit: 20. Please retry in 56.38s."}}'
    provider, calls = provider_for_sequence([(429, daily), (200, REPLY)], llm_retry_max_wait_s=30)

    with pytest.raises(LLMError) as caught:
        await drain(provider)

    assert len(calls) == 1
    assert "429" in str(caught.value)


async def test_an_exhausted_credit_balance_is_not_retried():
    # OpenAI: retrying a billing 429 never restores access.
    no_credit = (
        '{"error":{"message":"You have no credits remaining.","type":"insufficient_quota",'
        '"param":null,"code":"credit_balance_exhausted"}}'
    )
    provider, calls = provider_for_sequence([(429, no_credit), (200, REPLY)])

    with pytest.raises(LLMError) as caught:
        await drain(provider)

    assert len(calls) == 1
    assert "credit_balance_exhausted" in str(caught.value)


async def test_gives_up_after_the_configured_retries():
    provider, calls = provider_for_sequence([(503, "unavailable")], llm_max_retries=2)

    with pytest.raises(LLMError) as caught:
        await drain(provider)

    assert len(calls) == 3
    assert "503" in str(caught.value)


async def test_a_client_error_is_not_retried():
    provider, calls = provider_for_sequence([(400, '{"error":"bad request"}'), (200, REPLY)])

    with pytest.raises(LLMError):
        await drain(provider)

    assert len(calls) == 1


async def test_an_empty_reply_is_retried_once():
    provider, calls = provider_for_sequence([(200, EMPTY), (200, REPLY)])

    items = await drain(provider)

    assert len(calls) == 2
    assert items[-1].content == "ok"


async def test_a_second_empty_reply_is_passed_through():
    # An empty turn after a tool result can be legitimate, so it is not an error.
    provider, calls = provider_for_sequence([(200, EMPTY)])

    items = await drain(provider)

    assert len(calls) == 2
    assert isinstance(items[-1], CompletionResult)
    assert items[-1].content == ""
    assert items[-1].tool_calls == []


async def test_a_tool_call_with_no_text_is_not_treated_as_empty():
    tool_only = sse(
        [
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {"index": 0, "id": "c0", "function": {"name": "calculator", "arguments": "{}"}}
                            ]
                        }
                    }
                ]
            },
            {"choices": [{"delta": {}, "finish_reason": "tool_calls"}]},
        ]
    )
    provider, calls = provider_for_sequence([(200, tool_only)])

    items = await drain(provider)

    assert len(calls) == 1
    assert items[-1].tool_calls[0].name == "calculator"


async def test_missing_api_key_is_rejected_before_the_request():
    provider = OpenAICompatibleProvider(Settings(openrouter_api_key=""))

    with pytest.raises(LLMError) as caught:
        await drain(provider)

    assert "openrouter" in str(caught.value)


# --- Per-model gateway routing (Section 8: "model flexibility") -------------


def routing_probe() -> tuple[OpenAICompatibleProvider, list[httpx.Request]]:
    """A provider whose transport records the request instead of sending it."""
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        # A real reply, not an empty one: an empty reply is retried, which
        # would record a second request.
        return httpx.Response(200, text=REPLY, headers={"content-type": "text/event-stream"})

    configured = Settings(
        openrouter_api_key="router-key",
        llm_base_url="https://router.test/v1",
        groq_api_key="groq-key",
        groq_base_url="https://groq.test/v1",
        google_api_key="google-key",
        google_base_url="https://google.test/v1",
        openai_api_key="openai-key",
        openai_base_url="https://openai.test/v1",
    )
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleProvider(configured, client=client), seen


async def call_with_model(model: str) -> httpx.Request:
    provider, seen = routing_probe()

    async for _ in provider.stream_chat(
        agent=AgentConfig(id="a", name="A", model=model),
        messages=[Message(role="user", content="hello")],
        tools=[],
    ):
        pass

    assert len(seen) == 1
    return seen[0]


@pytest.mark.parametrize(
    ("model", "host", "key"),
    [
        ("openai/gpt-4o-mini", "router.test", "router-key"),
        ("openai/gpt-oss-120b", "groq.test", "groq-key"),
        ("gemini-3.6-flash", "google.test", "google-key"),
        ("gpt-4o-mini", "openai.test", "openai-key"),
    ],
)
async def test_model_selects_its_gateway(model: str, host: str, key: str):
    request = await call_with_model(model)

    assert request.url.host == host
    assert request.url.path.endswith("/chat/completions")
    assert request.headers["authorization"] == f"Bearer {key}"


async def test_unlisted_model_falls_back_to_the_default_gateway():
    """An unknown model must not crash mid-run; the API validates the catalog."""
    request = await call_with_model("some/model-not-in-the-catalog")

    assert request.url.host == "router.test"


# --- Output cap (Section 13: keeping a run cheap) ---------------------------


async def payload_for(agent_config: AgentConfig) -> dict:
    provider, seen = routing_probe()

    async for _ in provider.stream_chat(
        agent=agent_config, messages=[Message(role="user", content="hi")], tools=[]
    ):
        pass

    return json.loads(seen[0].content)


async def test_catalog_caps_the_reply_when_the_agent_sets_no_limit():
    """Some gateways reserve credit for the whole output window up front."""
    payload = await payload_for(AgentConfig(id="a", name="A", model="openai/gpt-4o-mini"))

    assert payload["max_tokens"] == 16384


async def test_the_agents_own_limit_wins():
    payload = await payload_for(
        AgentConfig(id="a", name="A", model="openai/gpt-4o-mini", max_tokens=99)
    )

    assert payload["max_tokens"] == 99


async def test_an_uncapped_unlisted_model_sends_no_limit():
    payload = await payload_for(AgentConfig(id="a", name="A", model="some/unlisted"))

    assert "max_tokens" not in payload


# --- Gateway-specific tool-call data ----------------------------------------


def tool_call_chunk(extra: dict | None = None) -> dict:
    fragment = {
        "index": 0,
        "id": "call_1",
        "type": "function",
        "function": {"name": "calculator", "arguments": '{"expression":"12 * 9"}'},
    }
    if extra:
        fragment["extra_content"] = extra
    return {"choices": [{"delta": {"tool_calls": [fragment]}, "finish_reason": "tool_calls"}]}


SIGNATURE = {"google": {"thought_signature": "opaque-blob"}}


async def test_extra_content_on_a_tool_call_is_kept():
    """Google rejects the follow-up turn if its signature is not handed back."""
    items = await drain(provider_for(sse([tool_call_chunk(SIGNATURE)])))

    call = items[-1].tool_calls[0]
    assert call.extra_content == SIGNATURE


async def test_a_tool_call_without_extra_content_carries_none():
    items = await drain(provider_for(sse([tool_call_chunk()])))

    assert items[-1].tool_calls[0].extra_content is None


async def test_extra_content_is_sent_back_on_the_next_turn():
    provider, seen = routing_probe()

    async for _ in provider.stream_chat(
        agent=AgentConfig(id="a", name="A", model="gemini-3.6-flash"),
        messages=[
            Message(role="user", content="12 * 9?"),
            Message(
                role="assistant",
                tool_calls=[
                    ToolCall(
                        id="call_1",
                        name="calculator",
                        arguments={"expression": "12 * 9"},
                        extra_content=SIGNATURE,
                    )
                ],
            ),
            Message(role="tool", content="108", tool_call_id="call_1"),
        ],
        tools=[],
    ):
        pass

    assistant = json.loads(seen[0].content)["messages"][1]
    assert assistant["tool_calls"][0]["extra_content"] == SIGNATURE


async def test_no_extra_content_key_when_the_gateway_gave_none():
    """OpenAI and Groq reject unknown fields on a tool call."""
    provider, seen = routing_probe()

    async for _ in provider.stream_chat(
        agent=AgentConfig(id="a", name="A", model="openai/gpt-4o-mini"),
        messages=[
            Message(role="user", content="12 * 9?"),
            Message(
                role="assistant",
                tool_calls=[
                    ToolCall(id="call_1", name="calculator", arguments={"expression": "12 * 9"})
                ],
            ),
            Message(role="tool", content="108", tool_call_id="call_1"),
        ],
        tools=[],
    ):
        pass

    assistant = json.loads(seen[0].content)["messages"][1]
    assert "extra_content" not in assistant["tool_calls"][0]
