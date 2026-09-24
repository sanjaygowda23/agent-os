"""Provider abstraction (roadmap Section 8: "OpenRouter / provider abstraction").

The loop in executor/loop.py talks only to the `LLMProvider` interface, so
swapping gateways is a constructor change rather than a rewrite. OpenRouter,
Groq and Google's compatibility endpoint all speak the OpenAI-compatible wire
format, which is what `OpenAICompatibleProvider` implements; the gateway is
chosen per model, so one provider instance serves all three.
"""

from __future__ import annotations

import json
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

import httpx

from catalog import get_catalog
from config import Settings
from schemas import AgentConfig, Message, ToolCall, ToolDefinition


class LLMError(RuntimeError):
    """Provider call failed in a way the run cannot recover from."""


@dataclass
class ContentDelta:
    """A streamed fragment of the assistant's reply (Phase 1: streaming)."""

    text: str


@dataclass
class CompletionResult:
    """The assembled turn, yielded last."""

    content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    finish_reason: str = "stop"
    prompt_tokens: int = 0
    completion_tokens: int = 0
    # True when the provider reported no usage and the counts are estimated.
    usage_estimated: bool = False


LLMStreamItem = ContentDelta | CompletionResult


class LLMProvider(ABC):
    """What the agent loop depends on. Nothing wider."""

    @abstractmethod
    def stream_chat(
        self,
        *,
        agent: AgentConfig,
        messages: list[Message],
        tools: list[ToolDefinition],
    ) -> AsyncIterator[LLMStreamItem]:
        """Stream one assistant turn, ending with a single CompletionResult."""


def _messages_to_wire(messages: list[Message]) -> list[dict[str, Any]]:
    """Translate our Message shape into the OpenAI-compatible payload."""
    wire: list[dict[str, Any]] = []

    for message in messages:
        if message.role == "tool":
            wire.append(
                {
                    "role": "tool",
                    "content": message.content,
                    "tool_call_id": message.tool_call_id or "",
                }
            )
            continue

        entry: dict[str, Any] = {"role": message.role, "content": message.content}

        if message.tool_calls:
            entry["tool_calls"] = [
                {
                    "id": call.id,
                    "type": "function",
                    "function": {
                        "name": call.name,
                        "arguments": json.dumps(call.arguments),
                    },
                    # Returned only when the gateway gave us one.
                    **({"extra_content": call.extra_content} if call.extra_content else {}),
                }
                for call in message.tool_calls
            ]
            # A tool-calling turn may carry no prose; the field must still exist.
            entry["content"] = message.content or None

        wire.append(entry)

    return wire


def _tools_to_wire(tools: list[ToolDefinition]) -> list[dict[str, Any]]:
    """Section 4: name, description and JSON Schema, in the provider's shape."""
    return [
        {
            "type": "function",
            "function": {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.input_schema or {"type": "object", "properties": {}},
            },
        }
        for tool in tools
    ]


def _estimate_tokens(text: str) -> int:
    """Rough fallback when the provider reports no usage. ~4 chars per token."""
    return max(1, len(text) // 4)


class _ToolCallAccumulator:
    """Reassembles tool calls that arrive as fragments across stream chunks.

    Providers send `arguments` as partial JSON split over many chunks, keyed by
    index, so nothing can be parsed until the stream ends. Any `extra_content`
    on a fragment is kept whole and handed straight back on the next turn.
    """

    def __init__(self) -> None:
        self._by_index: dict[int, dict[str, str]] = {}
        # Gateway-specific data to hand back unchanged; see ToolCall.
        self._extra: dict[int, dict[str, Any]] = {}

    def add(self, fragments: list[dict[str, Any]]) -> None:
        for fragment in fragments:
            index = fragment.get("index", 0)
            slot = self._by_index.setdefault(index, {"id": "", "name": "", "arguments": ""})

            if fragment.get("id"):
                slot["id"] = fragment["id"]

            if fragment.get("extra_content"):
                self._extra[index] = fragment["extra_content"]

            function = fragment.get("function") or {}
            if function.get("name"):
                slot["name"] = function["name"]
            if function.get("arguments"):
                slot["arguments"] += function["arguments"]

    def build(self) -> list[ToolCall]:
        calls: list[ToolCall] = []

        for index in sorted(self._by_index):
            slot = self._by_index[index]
            if not slot["name"]:
                continue

            raw = slot["arguments"].strip() or "{}"
            try:
                arguments = json.loads(raw)
            except json.JSONDecodeError:
                # Malformed arguments are surfaced to the model as a tool error
                # rather than crashing the run; the loop feeds it back.
                arguments = {"__malformed_arguments__": raw}

            if not isinstance(arguments, dict):
                arguments = {"value": arguments}

            calls.append(
                ToolCall(
                    id=slot["id"] or f"call_{index}",
                    name=slot["name"],
                    arguments=arguments,
                    extra_content=self._extra.get(index),
                )
            )

        return calls


class OpenAICompatibleProvider(LLMProvider):
    """Streaming client for any OpenAI-compatible gateway.

    Section 8 asks for "model flexibility", so the gateway is chosen **per
    model** rather than per process: the model's `provider` in
    packages/llm/models.json selects the base URL and key. OpenRouter, Groq
    and Google's compatibility endpoint all speak the same wire format, so one
    client covers them and a run can use whichever model its agent is
    configured with.
    """

    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        self._settings = settings
        self._client = client

    def _gateway(self, model_id: str) -> tuple[str, str, str]:
        """The provider name, base URL and key serving this model."""
        entry = get_catalog().get(model_id)
        # An unlisted model falls back to the default gateway rather than
        # failing here: the API validates against the catalog already, and a
        # clear auth error beats a crash mid-run.
        provider = entry.provider if entry else "openrouter"
        base_url, api_key = self._settings.gateway_for(provider)
        return provider, base_url, api_key

    def _headers(self, api_key: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            # OpenRouter attribution headers; ignored by other gateways.
            "HTTP-Referer": self._settings.app_url,
            "X-Title": self._settings.app_title,
        }

    def _payload(
        self,
        agent: AgentConfig,
        messages: list[Message],
        tools: list[ToolDefinition],
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": agent.model,
            "messages": _messages_to_wire(messages),
            "temperature": agent.temperature,
            "stream": True,
            # Ask for a usage chunk so cost tracking uses real numbers.
            "stream_options": {"include_usage": True},
        }

        # The agent's own limit wins; otherwise the catalog's cap applies.
        # Without either, a gateway may reserve credit for the model's whole
        # output window and refuse the call outright (observed on OpenRouter's
        # free tier), so leaving it unset is not the safe default it looks.
        entry = get_catalog().get(agent.model)
        max_tokens = agent.max_tokens or (entry.max_output_tokens if entry else 0)
        if max_tokens:
            payload["max_tokens"] = max_tokens

        if tools:
            payload["tools"] = _tools_to_wire(tools)
            payload["tool_choice"] = "auto"

        return payload

    async def stream_chat(
        self,
        *,
        agent: AgentConfig,
        messages: list[Message],
        tools: list[ToolDefinition],
    ) -> AsyncIterator[LLMStreamItem]:
        provider, base_url, api_key = self._gateway(agent.model)
        if not api_key:
            raise LLMError(f"No API key configured for the {provider} gateway.")

        content_parts: list[str] = []
        accumulator = _ToolCallAccumulator()
        finish_reason = "stop"
        prompt_tokens = 0
        completion_tokens = 0
        saw_usage = False

        client = self._client or httpx.AsyncClient(timeout=self._settings.llm_request_timeout_s)
        owns_client = self._client is None

        try:
            async with client.stream(
                "POST",
                f"{base_url}/chat/completions",
                headers=self._headers(api_key),
                json=self._payload(agent, messages, tools),
            ) as response:
                if response.status_code >= 400:
                    body = (await response.aread()).decode("utf-8", errors="replace")
                    raise LLMError(
                        f"{provider} request failed ({response.status_code}): {body[:500]}"
                    )

                async for line in response.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue

                    data = line[len("data:") :].strip()
                    if data == "[DONE]":
                        break

                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue

                    usage = chunk.get("usage")
                    if usage:
                        saw_usage = True
                        prompt_tokens = usage.get("prompt_tokens", prompt_tokens)
                        completion_tokens = usage.get("completion_tokens", completion_tokens)

                    choices = chunk.get("choices") or []
                    if not choices:
                        continue

                    choice = choices[0]
                    if choice.get("finish_reason"):
                        finish_reason = choice["finish_reason"]

                    delta = choice.get("delta") or {}

                    text = delta.get("content")
                    if text:
                        content_parts.append(text)
                        yield ContentDelta(text=text)

                    if delta.get("tool_calls"):
                        accumulator.add(delta["tool_calls"])

        except httpx.HTTPError as error:
            raise LLMError(f"LLM request failed: {error}") from error
        finally:
            if owns_client:
                await client.aclose()

        content = "".join(content_parts)

        if not saw_usage:
            prompt_tokens = sum(_estimate_tokens(m.content) for m in messages)
            completion_tokens = _estimate_tokens(content)

        yield CompletionResult(
            content=content,
            tool_calls=accumulator.build(),
            finish_reason=finish_reason,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            usage_estimated=not saw_usage,
        )
