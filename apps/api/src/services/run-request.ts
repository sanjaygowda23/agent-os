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
  asc,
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
    const prior = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, run.conversationId))
      .orderBy(asc(messages.createdAt))
      .limit(200);

    // The run's own input was already stored as the last user message; the
    // runtime is given it separately, so including it here would duplicate it.
    const withoutTrigger = prior.filter(
      (message, index) =>
        !(index === prior.length - 1 && message.role === 'user' && message.content === run.input),
    );

    history = withoutTrigger.map((message) => ({
      role: message.role,
      content: message.content,
      tool_calls: (message.toolCalls as ToolCall[] | null) ?? null,
      tool_call_id: message.toolCallId,
      name: message.toolName,
    }));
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
    try {
      const [native, discoveries] = await Promise.all([
        fetchToolCatalog(),
        discoverMcpServers(mcpServers),
      ]);
      catalog = [...native.tools, ...discoveries.flatMap((entry) => entry.tools)];
    } catch {
      // A run without tools is degraded but still useful; failing here would
      // lose the run entirely because a server was briefly unreachable.
      catalog = [];
    }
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
