/**
 * Assemble everything a run needs, from a `runs` row.
 *
 * One implementation, used by both the API (for an interactive run) and
 * `apps/worker` (for a background or scheduled one), so a backgrounded run is
 * configured exactly like an interactive one — same tools, same MCP servers,
 * same sub-agents.
 */
import {
  and,
  agentTools,
  agents,
  desc,
  eq,
  getDatabase,
  integrations,
  messages,
  ne,
  runs,
} from '@agent-os/database';
import type { ToolDescriptor } from '@agent-os/tool-sdk';
import type { ToolCall } from '@agent-os/types';

import {
  discoverMcpServers,
  fetchToolCatalog,
  type RuntimeMcpServer,
  type RuntimeMessage,
  type RuntimeRunRequest,
  type RuntimeSubAgent,
  type RuntimeToolDefinition,
} from './agent-runtime-client.js';

/** How many past messages a run is given. */
export const HISTORY_LIMIT = 200;

type StoredMessage = Pick<
  typeof messages.$inferSelect,
  'role' | 'content' | 'toolCalls' | 'toolCallId' | 'toolName'
>;

/**
 * Turn the newest stored messages (newest first) into chronological history.
 *
 * - The run's own input was already stored as the newest user message; the
 *   runtime is given it separately, so it is dropped here to avoid sending it
 *   twice.
 * - Cutting at a fixed count can split a tool exchange: the `tool` results
 *   survive but the assistant message that requested them falls off the
 *   front. Providers reject a tool message with no preceding call, so leading
 *   tool messages are dropped.
 */
export function historyFromNewest(newestFirst: StoredMessage[], runInput: string): RuntimeMessage[] {
  const chronological = [...newestFirst].reverse();

  const last = chronological[chronological.length - 1];
  if (last && last.role === 'user' && last.content === runInput) {
    chronological.pop();
  }

  let start = 0;
  while (start < chronological.length && chronological[start]!.role === 'tool') {
    start += 1;
  }

  return chronological.slice(start).map((message) => ({
    role: message.role,
    content: message.content,
    tool_calls: (message.toolCalls as ToolCall[] | null) ?? null,
    tool_call_id: message.toolCallId,
    name: message.toolName,
  }));
}

/** Turn stored tool policy into what the runtime expects. */
function toRuntimeTool(
  tool: typeof agentTools.$inferSelect,
  catalog: ToolDescriptor[],
): RuntimeToolDefinition[] {
  const descriptor = catalog.find((entry) => entry.name === tool.toolName);

  // Without a schema the model cannot pass arguments, so it is dropped rather
  // than advertised in a form it cannot use.
  if (!descriptor) return [];

  return [
    {
      name: tool.toolName,
      description: descriptor.description,
      input_schema: descriptor.inputSchema,
      permissions: {
        mode: tool.permissions.mode,
        requires_approval: tool.permissions.requiresApproval,
      },
      timeout_ms: tool.timeoutMs,
      retry_policy: {
        max_attempts: tool.retryPolicy.maxAttempts,
        backoff_ms: tool.retryPolicy.backoffMs,
      },
    },
  ];
}

/**
 * The runtime's own tools could not be listed, so the run was not started.
 *
 * Failing is the honest outcome: the catalogue comes from the same runtime
 * that would execute the run, so if it cannot answer this it is unlikely to
 * run an agent either - and a run that goes ahead without its tools looks
 * like it worked while doing nothing the agent was configured for.
 */
export class ToolCatalogUnavailableError extends Error {
  constructor(cause: unknown) {
    const detail = cause instanceof Error ? cause.message : 'unreachable';
    super(`The agent's tools could not be loaded from the agent runtime (${detail}).`);
    this.name = 'ToolCatalogUnavailableError';
  }
}

/** The native tool catalogue, with one retry for a runtime that blinked. */
async function nativeToolCatalog(): Promise<ToolDescriptor[]> {
  try {
    return (await fetchToolCatalog()).tools;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      return (await fetchToolCatalog()).tools;
    } catch (error) {
      throw new ToolCatalogUnavailableError(error);
    }
  }
}

export interface BuiltRun {
  request: RuntimeRunRequest;
  conversationId: string | null;
  agentId: string;
}

/**
 * Build the runtime request for an existing run.
 *
 * Returns null when the run no longer exists — it can be deleted between
 * being enqueued and being picked up.
 */
export async function buildRunRequest(
  runId: string,
  workspaceId: string,
): Promise<BuiltRun | null> {
  const db = getDatabase();

  const [run] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.workspaceId, workspaceId)))
    .limit(1);

  if (!run) return null;

  const [agent] = await db.select().from(agents).where(eq(agents.id, run.agentId)).limit(1);
  if (!agent) return null;

  // --- history, excluding the message that started this run ---------------
  let history: RuntimeMessage[] = [];

  if (run.conversationId) {
    // Newest first, so a long conversation keeps its recent turns. Ordering
    // ascending and taking 200 kept the *oldest* 200 and dropped what the user
    // had just been talking about.
    const newestFirst = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, run.conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(HISTORY_LIMIT);

    history = historyFromNewest(newestFirst, run.input);
  }

  // --- MCP servers (Section 3 Phase 3) -------------------------------------
  const mcpRows = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.workspaceId, workspaceId), eq(integrations.enabled, true)));

  const mcpServers: RuntimeMcpServer[] = mcpRows.map((row) => ({
    slug: row.slug,
    name: row.name,
    transport: row.transport,
    config: row.config,
  }));

  // --- the catalogue backing every tool descriptor -------------------------
  const allTools = await db
    .select()
    .from(agentTools)
    .where(and(eq(agentTools.workspaceId, workspaceId), eq(agentTools.enabled, true)));

  const ownTools = allTools.filter((tool) => tool.agentId === agent.id);

  let catalog: ToolDescriptor[] = [];
  if (ownTools.length > 0 || agent.canDelegate) {
    // Fetched separately on purpose. These used to share one Promise.all, so
    // an MCP server being slow or down also threw away every native tool, and
    // the run went ahead with none - which the model reports as "I have no
    // tools", or answers with nothing at all.
    const [native, discoveries] = await Promise.all([
      nativeToolCatalog(),
      // An MCP server is someone else's service. Losing its tools for one run
      // is a degraded run, not a failed one.
      discoverMcpServers(mcpServers).catch(() => []),
    ]);
    catalog = [...native, ...discoveries.flatMap((entry) => entry.tools)];
  }

  // --- sub-agents (Section 6) ----------------------------------------------
  let subAgents: RuntimeSubAgent[] = [];

  if (agent.canDelegate) {
    const candidates = await db
      .select()
      .from(agents)
      .where(and(eq(agents.workspaceId, workspaceId), ne(agents.id, agent.id)));

    subAgents = candidates.map((candidate) => ({
      agent: {
        id: candidate.id,
        name: candidate.name,
        system_prompt: candidate.systemPrompt,
        model: candidate.model,
        temperature: candidate.temperature,
        max_tokens: candidate.maxTokens,
        max_iterations: candidate.maxIterations,
        role: candidate.role,
        can_delegate: candidate.canDelegate,
        max_delegation_depth: candidate.maxDelegationDepth,
      },
      description: candidate.description,
      tools: allTools
        .filter((tool) => tool.agentId === candidate.id)
        .flatMap((tool) => toRuntimeTool(tool, catalog)),
    }));
  }

  return {
    conversationId: run.conversationId,
    agentId: agent.id,
    request: {
      run_id: run.id,
      workspace_id: workspaceId,
      agent: {
        id: agent.id,
        name: agent.name,
        system_prompt: agent.systemPrompt,
        model: agent.model,
        temperature: agent.temperature,
        max_tokens: agent.maxTokens,
        max_iterations: agent.maxIterations,
        role: agent.role,
        can_delegate: agent.canDelegate,
        max_delegation_depth: agent.maxDelegationDepth,
      },
      history,
      message: run.input,
      tools: ownTools.flatMap((tool) => toRuntimeTool(tool, catalog)),
      mcp_servers: mcpServers,
      sub_agents: subAgents,
      depth: 0,
    },
  };
}
