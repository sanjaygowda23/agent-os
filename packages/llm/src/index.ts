/**
 * LLM provider abstraction, TypeScript side (roadmap Section 8: "LLM gateway -
 * OpenRouter / provider abstraction - Model flexibility").
 *
 * The agent loop itself runs in services/agent-runtime (Section 9 puts
 * `executor/` there). What lives here is the part the Node side needs: the
 * model catalog, and the token/cost arithmetic behind Phase 1's "token and
 * estimated cost tracking".
 *
 * models.json is shared verbatim with the Python runtime so the two cannot
 * disagree about which models exist or what they cost. See
 * docs/decisions/0006-llm-abstraction-boundary.md.
 */
// Plain JSON import (resolveJsonModule): works under tsx, Next's bundler and
// tsc alike. Import attributes are deliberately avoided - webpack rejects them.
import catalog from '../models.json';

export interface ModelInfo {
  id: string;
  /** Which gateway serves this model: openrouter, groq, google, openai. */
  provider: string;
  label: string;
  contextWindow: number;
  /** Cap on one reply when the agent sets no max_tokens of its own. */
  maxOutputTokens: number;
  supportsTools: boolean;
  supportsStreaming: boolean;
  promptUsdPerMillion: number;
  completionUsdPerMillion: number;
}

export const MODELS: ModelInfo[] = catalog.models;
export const DEFAULT_MODEL: string = catalog.defaultModel;

export function getModel(id: string): ModelInfo | undefined {
  return MODELS.find((model) => model.id === id);
}

export function isKnownModel(id: string): boolean {
  return MODELS.some((model) => model.id === id);
}

/** Models usable by a tool-calling agent (Section 3, Phase 1: tool calling). */
export function toolCapableModels(): ModelInfo[] {
  return MODELS.filter((model) => model.supportsTools);
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

/**
 * Estimated USD cost of a run. Returns 0 for an unknown model rather than
 * throwing: a missing price must not fail an otherwise successful run.
 */
export function estimateCostUsd(modelId: string, usage: TokenUsage): number {
  const model = getModel(modelId);
  if (!model) return 0;

  const cost =
    (usage.promptTokens / 1_000_000) * model.promptUsdPerMillion +
    (usage.completionTokens / 1_000_000) * model.completionUsdPerMillion;

  // Six decimals matches runs.estimated_cost_usd numeric(12,6).
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function formatCostUsd(cost: number): string {
  if (cost === 0) return '$0.00';
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}
