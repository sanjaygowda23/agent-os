/**
 * Visual workflows (roadmap Section 3 Phase 8: "Save and execute workflows";
 * Section 8: React Flow).
 *
 * The graph is stored whole, as the editor produced it. Executing one creates
 * an ordinary `runs` row, so a workflow run appears in the Runs list and on
 * the Section 12 timeline exactly like an agent run.
 */
import { agents, and, desc, eq, getDatabase, inArray, runs, workflows } from '@agent-os/database';
import {
  createWorkflowSchema,
  updateWorkflowSchema,
  validateWorkflow,
  type Workflow,
  type WorkflowGraph,
} from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import { enqueueRun } from '../services/queue.js';

interface WorkflowParams {
  workflowId: string;
}

/**
 * Clear any agent step that names an agent outside this workspace.
 *
 * A graph is stored as the editor sent it, and an agent id in it is just a
 * string, so a crafted request could save a step naming another workspace's
 * agent. Execution already refuses to run one (the executor re-checks), but
 * the reference should not be stored at all.
 *
 * Cleared rather than rejected, in keeping with saving half-built graphs: the
 * step then reads as "Choose an agent for this node", which is also the right
 * message for an agent of this workspace that has since been deleted - and
 * rejecting would make such a workflow impossible to save until fixed. It
 * also answers the same way whether or not the id exists elsewhere.
 */
async function scopeAgentSteps(graph: WorkflowGraph, workspaceId: string): Promise<WorkflowGraph> {
  const named = [
    ...new Set(
      graph.nodes.flatMap((node) =>
        node.type === 'agent' && node.data.agentId ? [node.data.agentId] : [],
      ),
    ),
  ];
  if (named.length === 0) return graph;

  const owned = await getDatabase()
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.workspaceId, workspaceId), inArray(agents.id, named)));
  const allowed = new Set(owned.map((agent) => agent.id));

  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.type === 'agent' && node.data.agentId && !allowed.has(node.data.agentId)
        ? { ...node, data: { ...node.data, agentId: null } }
        : node,
    ),
  };
}

const workflowRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/workflows', { preHandler: requireWorkspace }, async (request) => {
    const rows = await getDatabase()
      .select()
      .from(workflows)
      .where(eq(workflows.workspaceId, request.workspace!.id))
      .orderBy(desc(workflows.updatedAt))
      .limit(100);

    return { workflows: rows as Workflow[] };
  });

  app.get<{ Params: WorkflowParams }>(
    '/api/workflows/:workflowId',
    { preHandler: requireWorkspace },
    async (request, reply) => {
      const [workflow] = await getDatabase()
        .select()
        .from(workflows)
        .where(
          and(
            eq(workflows.id, request.params.workflowId),
            eq(workflows.workspaceId, request.workspace!.id),
          ),
        )
        .limit(1);

      if (!workflow) {
        return reply
          .status(404)
          .send({ error: { code: 'workflow_not_found', message: 'Workflow not found.' } });
      }

      // Returned alongside so the editor can show problems without saving.
      return { workflow, issues: validateWorkflow(workflow.graph as WorkflowGraph) };
    },
  );

  app.post('/api/workflows', { preHandler: requireRole('member') }, async (request, reply) => {
    const parsed = createWorkflowSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid workflow payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    const [existing] = await getDatabase()
      .select({ id: workflows.id })
      .from(workflows)
      .where(
        and(eq(workflows.workspaceId, request.workspace!.id), eq(workflows.name, parsed.data.name)),
      )
      .limit(1);

    if (existing) {
      return reply.status(409).send({
        error: { code: 'workflow_exists', message: 'A workflow with that name already exists.' },
      });
    }

    const [created] = await getDatabase()
      .insert(workflows)
      .values({
        workspaceId: request.workspace!.id,
        name: parsed.data.name,
        description: parsed.data.description,
        graph: await scopeAgentSteps(parsed.data.graph, request.workspace!.id),
        createdBy: request.user!.id,
      })
      .returning();

    return reply.status(201).send({ workflow: created });
  });

  /**
   * Save the graph.
   *
   * An invalid graph is *saved*, not rejected — a half-built workflow is the
   * normal state of one being edited. Validation blocks execution instead.
   */
  app.patch<{ Params: WorkflowParams }>(
    '/api/workflows/:workflowId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const parsed = updateWorkflowSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid workflow payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const changes = parsed.data.graph
        ? {
            ...parsed.data,
            graph: await scopeAgentSteps(parsed.data.graph, request.workspace!.id),
          }
        : parsed.data;

      const [updated] = await getDatabase()
        .update(workflows)
        .set({ ...changes, updatedAt: new Date() })
        .where(
          and(
            eq(workflows.id, request.params.workflowId),
            eq(workflows.workspaceId, request.workspace!.id),
          ),
        )
        .returning();

      if (!updated) {
        return reply
          .status(404)
          .send({ error: { code: 'workflow_not_found', message: 'Workflow not found.' } });
      }

      return { workflow: updated, issues: validateWorkflow(updated.graph as WorkflowGraph) };
    },
  );

  app.delete<{ Params: WorkflowParams }>(
    '/api/workflows/:workflowId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const [deleted] = await getDatabase()
        .delete(workflows)
        .where(
          and(
            eq(workflows.id, request.params.workflowId),
            eq(workflows.workspaceId, request.workspace!.id),
          ),
        )
        .returning({ id: workflows.id });

      // Nothing matched: not in this workspace, or already gone. A 204 would
      // report a delete that did not happen.
      if (!deleted) {
        return reply
          .status(404)
          .send({ error: { code: 'workflow_not_found', message: 'Workflow not found.' } });
      }

      return reply.status(204).send();
    },
  );

  /** Execute a workflow in the background. */
  app.post<{ Params: WorkflowParams }>(
    '/api/workflows/:workflowId/execute',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const db = getDatabase();
      const workspaceId = request.workspace!.id;

      const [workflow] = await db
        .select()
        .from(workflows)
        .where(
          and(eq(workflows.id, request.params.workflowId), eq(workflows.workspaceId, workspaceId)),
        )
        .limit(1);

      if (!workflow) {
        return reply
          .status(404)
          .send({ error: { code: 'workflow_not_found', message: 'Workflow not found.' } });
      }

      const graph = workflow.graph as WorkflowGraph;
      const issues = validateWorkflow(graph);

      // Refusing to start beats failing halfway through with a half-finished
      // side effect already applied.
      if (issues.length > 0) {
        return reply.status(400).send({
          error: {
            code: 'workflow_invalid',
            message: 'This workflow is not ready to run.',
            details: issues,
          },
        });
      }

      const body = request.body as { input?: string } | undefined;

      // A run row needs an agent; the first agent node owns the run, which is
      // also what makes the workflow show up on that agent's Runs tab.
      const agentNode = graph.nodes.find((node) => node.type === 'agent' && node.data.agentId);

      let agentId = agentNode?.data.agentId ?? null;
      let model = '';

      if (agentId) {
        const [agent] = await db
          .select({ id: agents.id, model: agents.model })
          .from(agents)
          .where(and(eq(agents.id, agentId), eq(agents.workspaceId, workspaceId)))
          .limit(1);

        if (!agent) {
          return reply.status(400).send({
            error: {
              code: 'workflow_invalid',
              message: 'A node refers to an agent that no longer exists.',
            },
          });
        }
        model = agent.model;
      } else {
        // A tool-only workflow still needs an agent id for the run row.
        const [fallback] = await db
          .select({ id: agents.id, model: agents.model })
          .from(agents)
          .where(eq(agents.workspaceId, workspaceId))
          .limit(1);

        if (!fallback) {
          return reply.status(400).send({
            error: {
              code: 'no_agent',
              message: 'Create an agent before running a workflow.',
            },
          });
        }

        agentId = fallback.id;
        model = fallback.model;
      }

      const [run] = await db
        .insert(runs)
        .values({
          workspaceId,
          agentId,
          workflowId: workflow.id,
          status: 'queued',
          model,
          input: body?.input ?? '',
          createdBy: request.user!.id,
        })
        .returning({ id: runs.id });

      try {
        await enqueueRun(run!.id, workspaceId);
      } catch (error) {
        request.log.error({ err: error }, 'could not enqueue workflow run');

        await db
          .update(runs)
          .set({
            status: 'failed',
            error: 'The task queue is not reachable, so the workflow never started.',
            finishedAt: new Date(),
          })
          .where(eq(runs.id, run!.id));

        return reply.status(503).send({
          error: { code: 'queue_unavailable', message: 'The task queue is not reachable.' },
        });
      }

      return reply.status(202).send({ runId: run!.id });
    },
  );
};

export default workflowRoutes;
