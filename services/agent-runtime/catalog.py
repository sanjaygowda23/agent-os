"""Model catalog.

Loads packages/llm/models.json - the same file the TypeScript side imports - so
token and cost accounting cannot drift between the two languages.
See docs/decisions/0006-llm-abstraction-boundary.md.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from config import REPO_ROOT

CATALOG_PATH = REPO_ROOT / "packages" / "llm" / "models.json"


@dataclass(frozen=True)
class ModelInfo:
    id: str
    provider: str
    label: str
    context_window: int
    # Cap on one reply when the agent sets no max_tokens. 0 means no cap.
    max_output_tokens: int
    supports_tools: bool
    supports_streaming: bool
    prompt_usd_per_million: float
    completion_usd_per_million: float


@dataclass(frozen=True)
class Catalog:
    default_model: str
    models: dict[str, ModelInfo]

    def get(self, model_id: str) -> ModelInfo | None:
        return self.models.get(model_id)


@lru_cache(maxsize=1)
def get_catalog() -> Catalog:
    raw = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    models = {
        entry["id"]: ModelInfo(
            id=entry["id"],
            # Older catalog entries predate multi-gateway routing.
            provider=entry.get("provider", "openrouter"),
            label=entry["label"],
            context_window=entry["contextWindow"],
            max_output_tokens=entry.get("maxOutputTokens", 0),
            supports_tools=entry["supportsTools"],
            supports_streaming=entry["supportsStreaming"],
            prompt_usd_per_million=entry["promptUsdPerMillion"],
            completion_usd_per_million=entry["completionUsdPerMillion"],
        )
        for entry in raw["models"]
    }
    return Catalog(default_model=raw["defaultModel"], models=models)


def estimate_cost_usd(model_id: str, prompt_tokens: int, completion_tokens: int) -> float:
    """Estimated USD cost (Section 3, Phase 1: token and estimated cost tracking).

    An unknown model costs 0 rather than raising - a missing price must not
    fail an otherwise successful run.
    """
    model = get_catalog().get(model_id)
    if model is None:
        return 0.0

    # Deliberately unrounded. Per-call costs are often well below $0.000001,
    # so rounding here and then summing loses more than it tidies. The total is
    # rounded once, when it is stored as runs.estimated_cost_usd numeric(12,6).
    return (prompt_tokens / 1_000_000) * model.prompt_usd_per_million + (
        completion_tokens / 1_000_000
    ) * model.completion_usd_per_million
