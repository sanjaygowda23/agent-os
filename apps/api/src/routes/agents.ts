/**
 * Agent configuration (roadmap Section 10: `agents`, `agent_tools`;
 * Section 3 Phase 1: "Agent creation with system prompt and model
 * configuration"; Section 12: the agent configuration page).
 */
import {
  and,
  asc,
  desc,
  eq,
  getDatabase,
  agentTools,
  agents,
  integrations,
} from '@agent-os/database';
import { DEFAULT_MODEL, isKnownModel, MODELS } from '@agent-os/llm';
import { isPolicyAllowed, type ToolDescriptor } from '@agent-os/tool-sdk';
import {
  createAgentSchema,
  updateAgentSchema,
  upsertAgentToolSchema,
  type Agent,
} from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import { discoverMcpServers, fetchToolCatalog } from '../services/agent-runtime-client.js';

/**
 * The MCP tools currently offered to a workspace (Section 3 Phase 3).
 *
 * Discovery is live, so an unreachable server yields no tools rather than an
 * error — the rest of the catalogue still works, and the Integrations page is
 * where a broken server is diagnosed.
 */
async function workspaceMcpTools(
  workspaceId: string,
  log: { error: (context: unknown, message: string) => void },
): Promise<ToolDescriptor[]> {
  const rows = await getDatabase()
    .select()
    .from(integrations)
    .where(and(eq(integrations.workspaceId, workspaceId), eq(integrations.enabled, true)));

  if (rows.length === 0) return [];

  try {
    const discoveries = await discoverMcpServers(
      rows.map((row) => ({
        slug: row.slug,
        name: row.name,
        transport: row.transport,
        config: row.config,
      })),
    );

    return discoveries.flatMap((discovery) => discovery.tools);
  } catch (error) {
    log.error({ err: error }, 'MCP discovery failed while building the tool catalogue');
    return [];
  }
}

interface AgentParams {
  agentId: string;
}

interface AgentToolParams extends AgentParams {
  toolName: string;
}

const agentRoutes: FastifyPluginAsync = async (app) => {
  /** The model catalog, so the UI never hardcodes one (Section 8). */
  app.get('/api/models', { preHandler: requireWorkspace }, async () => ({
    defaultModel: DEFAULT_MODEL,
    models: MODELS,
  }));

  /**
   * The tool catalogue (Section 4), read from the runtime.
   *
   * Which tools exist depends on the runtime build, so this is not stored.
   */
  app.get('/api/tools', { preHandler: requireWorkspace }, async (request, reply) => {
    try {
      const [native, mcp] = await Promise.all([
        fetchToolCatalog(),
        workspaceMcpTools(request.workspace!.id, app.log),
      ]);

      return { tools: [...native.tools, ...mcp] };
    } catch (error) {
      app.log.error({ err: error }, 'tool catalogue unavailable');
      return reply.status(503).send({
        error: {
          code: 'runtime_unavailable',
          message: 'The agent runtime is not reachable, so the tool list is unavailable.',
        },
      });
    }
  });

  app.get('/api/agents', { preHandler: requireWorkspace }, async (request) => {
    const rows = await getDatabase()
      .select()
      .from(agents)
      .where(eq(agents.workspaceId, request.workspace!.id))
      // Newest first: you create an agent and immediately want to open it,
      // which alphabetical order buries as soon as there are more than a few.
      .orderBy(desc(agents.createdAt));

    return { agents: rows as Agent[] };
  });

  app.post('/api/agents', { preHandler: requireRole('member') }, async (request, reply) => {
    const parsed = createAgentSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid agent payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    if (!isKnownModel(parsed.data.model)) {
      return reply.status(400).send({
        error: { code: 'unknown_model', message: `Unknown model: ${parsed.data.model}` },
      });
    }

    const [existing] = await getDatabase()
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.workspaceId, request.workspace!.id), eq(agents.name, parsed.data.name)))
      .limit(1);

    if (existing) {
      return reply.status(409).send({
        error: { code: 'agent_exists', message: 'An agent with that name already exists.' },
      });
    }

    const [created] = await getDatabase()
      .insert(agents)
      .values({
        ...parsed.data,
        workspaceId: request.workspace!.id,
        createdBy: request.user!.id,
      })
      .returning();

    return reply.status(201).send({ agent: created });
  });

  app.get<{ Params: AgentParams }>(
    '/api/agents/:agentId',
    { preHandler: requireWorkspace },
    async (request, reply) => {
      const [agent] = await getDatabase()
        .select()
        .from(agents)
        .where(
          and(eq(agents.id, request.params.agentId), eq(agents.workspaceId, request.workspace!.id)),
        )
        .limit(1);

      if (!agent) {
        return reply
          .status(404)
          .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
      }

      const tools = await getDatabase()
        .select()
        .from(agentTools)
        .where(eq(agentTools.agentId, agent.id))
        .orderBy(asc(agentTools.toolName));

      return { agent, tools };
    },
  );

  app.patch<{ Params: AgentParams }>(
    '/api/agents/:agentId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const parsed = updateAgentSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid agent payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      if (parsed.data.model && !isKnownModel(parsed.data.model)) {
        return reply.status(400).send({
          error: { code: 'unknown_model', message: `Unknown model: ${parsed.data.model}` },
        });
      }

      const [updated] = await getDatabase()
        .update(agents)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(
          and(eq(agents.id, request.params.agentId), eq(agents.workspaceId, request.workspace!.id)),
        )
        .returning();

      if (!updated) {
        return reply
          .status(404)
          .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
      }

      return { agent: updated };
    },
  );

  app.delete<{ Params: AgentParams }>(
    '/api/agents/:agentId',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const [deleted] = await getDatabase()
        .delete(agents)
        .where(
          and(eq(agents.id, request.params.agentId), eq(agents.workspaceId, request.workspace!.id)),
        )
        .returning({ id: agents.id });

      // Nothing matched: not in this workspace, or already gone. A 204 would
      // report a delete that did not happen.
      if (!deleted) {
        return reply
          .status(404)
          .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
      }

      return reply.status(204).send();
    },
  );

  // -------------------------------------------------------------------------
  // agent_tools - Section 4's per-tool permissions, timeout and retry policy.
  // Tool implementations arrive in Step 3; the policy is configurable now.
  // -------------------------------------------------------------------------

  app.put<{ Params: AgentParams }>(
    '/api/agents/:agentId/tools',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const parsed = upsertAgentToolSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid tool payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const db = getDatabase();
      const [agent] = await db
        .select({ id: agents.id })
        .from(agents)
        .where(
          and(eq(agents.id, request.params.agentId), eq(agents.workspaceId, request.workspace!.id)),
        )
        .limit(1);

      if (!agent) {
        return reply
          .status(404)
          .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
      }

      // Section 7: an operator may tighten a tool's policy but not declare a
      // write tool read-only. The runtime enforces this too; refusing here
      // means a bad policy is never stored in the first place.
      try {
        const [native, mcp] = await Promise.all([
          fetchToolCatalog(),
          workspaceMcpTools(request.workspace!.id, app.log),
        ]);
        const descriptor = [...native.tools, ...mcp].find(
          (entry) => entry.name === parsed.data.toolName,
        );

        if (!descriptor) {
          return reply.status(400).send({
            error: {
              code: 'unknown_tool',
              message: `No tool named '${parsed.data.toolName}' is available in this runtime.`,
            },
          });
        }

        const verdict = isPolicyAllowed(descriptor, { permissions: parsed.data.permissions });
        if (!verdict.allowed) {
          return reply.status(400).send({
            error: { code: 'invalid_tool_policy', message: verdict.reason! },
          });
        }
      } catch (error) {
        app.log.error({ err: error }, 'could not validate tool policy');
        return reply.status(503).send({
          error: {
            code: 'runtime_unavailable',
            message: 'The agent runtime is not reachable, so tools cannot be assigned.',
          },
        });
      }

      const [tool] = await db
        .insert(agentTools)
        .values({
          workspaceId: request.workspace!.id,
          agentId: agent.id,
          toolName: parsed.data.toolName,
          enabled: parsed.data.enabled,
          permissions: parsed.data.permissions,
          timeoutMs: parsed.data.timeoutMs,
          retryPolicy: parsed.data.retryPolicy,
        })
        .onConflictDoUpdate({
          target: [agentTools.agentId, agentTools.toolName],
          set: {
            enabled: parsed.data.enabled,
            permissions: parsed.data.permissions,
            timeoutMs: parsed.data.timeoutMs,
            retryPolicy: parsed.data.retryPolicy,
            updatedAt: new Date(),
          },
        })
        .returning();

      return { tool };
    },
  );

  app.delete<{ Params: AgentToolParams }>(
    '/api/agents/:agentId/tools/:toolName',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const [deleted] = await getDatabase()
        .delete(agentTools)
        .where(
          and(
            eq(agentTools.agentId, request.params.agentId),
            eq(agentTools.toolName, request.params.toolName),
            eq(agentTools.workspaceId, request.workspace!.id),
          ),
        )
        .returning({ id: agentTools.id });

      if (!deleted) {
        return reply.status(404).send({
          error: { code: 'tool_not_assigned', message: 'That tool is not assigned to this agent.' },
        });
      }

      return reply.status(204).send();
    },
  );
};

export default agentRoutes;
