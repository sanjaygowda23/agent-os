/**
 * Scheduled and background tasks (roadmap Section 10: `tasks`; Section 3
 * Phase 7: "Scheduled/cron tasks"; Section 12 sidebar: Tasks, Automations).
 *
 * A task is a standing instruction: an agent, a message, and either "run it
 * now in the background" or a cron expression. Execution is BullMQ's job —
 * this route owns the record and keeps the repeatable job in step with it.
 */
import {
  and,
  agents,
  artifacts,
  desc,
  eq,
  getDatabase,
  tasks,
  workspaceMembers,
} from '@agent-os/database';
import { createTaskSchema, updateTaskSchema, type Task } from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireUser } from '../auth/middleware.js';
import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import {
  enqueueRun,
  registerSchedule,
  removeSchedule,
  startRunForTask,
} from '../services/queue.js';

interface TaskParams {
  taskId: string;
}

const taskRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/tasks', { preHandler: requireWorkspace }, async (request) => {
    const rows = await getDatabase()
      .select()
      .from(tasks)
      .where(eq(tasks.workspaceId, request.workspace!.id))
      .orderBy(desc(tasks.createdAt))
      .limit(200);

    return { tasks: rows as Task[] };
  });

  app.post('/api/tasks', { preHandler: requireRole('member') }, async (request, reply) => {
    const parsed = createTaskSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid task payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    const db = getDatabase();

    // An agent id from the body is never trusted on its own.
    const [agent] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.id, parsed.data.agentId), eq(agents.workspaceId, request.workspace!.id)))
      .limit(1);

    if (!agent) {
      return reply
        .status(404)
        .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
    }

    const [created] = await db
      .insert(tasks)
      .values({
        workspaceId: request.workspace!.id,
        agentId: agent.id,
        name: parsed.data.name,
        kind: parsed.data.kind,
        cronExpression: parsed.data.cronExpression,
        input: parsed.data.input,
        enabled: parsed.data.enabled,
        createdBy: request.user!.id,
      })
      .returning();

    try {
      if (created!.kind === 'scheduled' && created!.enabled) {
        await registerSchedule(created!.id, request.workspace!.id, created!.cronExpression!);
      }
    } catch (error) {
      // The row exists but the schedule does not, which would be an invisible
      // failure. Remove it and say so.
      await db.delete(tasks).where(eq(tasks.id, created!.id));
      app.log.error({ err: error }, 'could not register schedule');

      return reply.status(503).send({
        error: {
          code: 'queue_unavailable',
          message: 'The task queue is not reachable, so the schedule could not be created.',
        },
      });
    }

    return reply.status(201).send({ task: created });
  });

  app.patch<{ Params: TaskParams }>(
    '/api/tasks/:taskId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const parsed = updateTaskSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid task payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const db = getDatabase();

      const [updated] = await db
        .update(tasks)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(
          and(eq(tasks.id, request.params.taskId), eq(tasks.workspaceId, request.workspace!.id)),
        )
        .returning();

      if (!updated) {
        return reply
          .status(404)
          .send({ error: { code: 'task_not_found', message: 'Task not found.' } });
      }

      // Re-register so enabling, disabling or re-timing takes effect now
      // rather than at the next process restart.
      if (updated.kind === 'scheduled') {
        await removeSchedule(updated.id).catch(() => undefined);

        if (updated.enabled && updated.cronExpression) {
          await registerSchedule(updated.id, updated.workspaceId, updated.cronExpression).catch(
            (error: unknown) => app.log.error({ err: error }, 'could not re-register schedule'),
          );
        }
      }

      return { task: updated };
    },
  );

  app.delete<{ Params: TaskParams }>(
    '/api/tasks/:taskId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const [deleted] = await getDatabase()
        .delete(tasks)
        .where(
          and(eq(tasks.id, request.params.taskId), eq(tasks.workspaceId, request.workspace!.id)),
        )
        .returning({ id: tasks.id });

      // Nothing matched: not in this workspace, or already gone. Saying 204
      // would tell the caller a delete happened that did not.
      if (!deleted) {
        return reply
          .status(404)
          .send({ error: { code: 'task_not_found', message: 'Task not found.' } });
      }

      // Only now, once the task is known to be this workspace's. The schedule
      // is found by task id alone, so removing it first let any member of any
      // workspace stop another workspace's automation by naming its id.
      await removeSchedule(deleted.id).catch(() => undefined);

      return reply.status(204).send();
    },
  );

  /** Run a task now, without waiting for its schedule. */
  app.post<{ Params: TaskParams }>(
    '/api/tasks/:taskId/run',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const db = getDatabase();

      const [task] = await db
        .select()
        .from(tasks)
        .where(
          and(eq(tasks.id, request.params.taskId), eq(tasks.workspaceId, request.workspace!.id)),
        )
        .limit(1);

      if (!task) {
        return reply
          .status(404)
          .send({ error: { code: 'task_not_found', message: 'Task not found.' } });
      }

      try {
        const runId = await startRunForTask(task, request.user!.id);
        return reply.status(202).send({ runId });
      } catch (error) {
        app.log.error({ err: error }, 'could not enqueue task run');
        return reply.status(503).send({
          error: {
            code: 'queue_unavailable',
            message: 'The task queue is not reachable.',
          },
        });
      }
    },
  );

  // -------------------------------------------------------------------------
  // artifacts (Section 10) - Section 12 sidebar: Files
  // -------------------------------------------------------------------------

  app.get('/api/artifacts', { preHandler: requireWorkspace }, async (request) => {
    const query = request.query as { runId?: string } | undefined;

    const conditions = [eq(artifacts.workspaceId, request.workspace!.id)];
    if (query?.runId) conditions.push(eq(artifacts.runId, query.runId));

    const rows = await getDatabase()
      .select()
      .from(artifacts)
      .where(and(...conditions))
      .orderBy(desc(artifacts.createdAt))
      .limit(200);

    return { artifacts: rows };
  });

  /**
   * Download an artifact.
   *
   * The one workspace-owned route that does not take the `x-workspace-id`
   * header, because it cannot: the browser reaches it by navigating — an
   * anchor with `download`, or "save link as" — and a navigation sends
   * cookies but cannot set a custom header. Requiring one made every
   * download fail with `workspace_required`.
   *
   * The artifact id is a UUID that already identifies the row, so asking the
   * client to name the workspace too was redundant. The tenant check is as
   * strong as before: look the artifact up, then confirm the signed-in user
   * belongs to the workspace that owns it. A non-member gets the same 404 as
   * everywhere else, so the URL reveals nothing by existing.
   */
  app.get<{ Params: { artifactId: string } }>(
    '/api/artifacts/:artifactId/download',
    { preHandler: requireUser },
    async (request, reply) => {
      const notFound = {
        error: { code: 'artifact_not_found', message: 'Artifact not found.' },
      };

      const [artifact] = await getDatabase()
        .select()
        .from(artifacts)
        .where(eq(artifacts.id, request.params.artifactId))
        .limit(1);

      if (!artifact) return reply.status(404).send(notFound);

      const [membership] = await getDatabase()
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, artifact.workspaceId),
            eq(workspaceMembers.userId, request.user!.id),
          ),
        )
        .limit(1);

      if (!membership) return reply.status(404).send(notFound);

      const { ArtifactMissingError, readArtifact } =
        await import('../services/workspace-storage.js');

      try {
        const body = await readArtifact(artifact.workspaceId, artifact.storagePath);

        return (
          reply
            .header('content-type', artifact.mimeType)
            // The name is constrained at creation, so it is safe in a header.
            .header('content-disposition', `attachment; filename="${artifact.name}"`)
            .send(body)
        );
      } catch (error) {
        request.log.error({ err: error }, 'artifact read failed');

        // 410 says the file is gone for good, and only a genuinely absent
        // object means that. An unreachable bucket is a retryable failure on
        // our side, and telling the user their file is gone would be a lie.
        if (error instanceof ArtifactMissingError) {
          return reply.status(410).send({
            error: {
              code: 'artifact_missing',
              message: 'The file backing this artifact is no longer available.',
            },
          });
        }

        return reply.status(502).send({
          error: {
            code: 'artifact_unavailable',
            message: 'Storage could not be reached. Try again in a moment.',
          },
        });
      }
    },
  );

  app.delete<{ Params: { artifactId: string } }>(
    '/api/artifacts/:artifactId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const workspaceId = request.workspace!.id;
      const [deleted] = await getDatabase()
        .delete(artifacts)
        .where(
          and(eq(artifacts.id, request.params.artifactId), eq(artifacts.workspaceId, workspaceId)),
        )
        .returning({ storagePath: artifacts.storagePath });

      // The file goes too. It used to stay in storage - on S3, a paid-for
      // object nothing pointed at any more. The row is already gone, so a
      // storage failure here is logged rather than reported: retrying the
      // delete would find no row, and the user's intent has been carried out.
      if (!deleted) {
        return reply
          .status(404)
          .send({ error: { code: 'artifact_not_found', message: 'Artifact not found.' } });
      }

      const { deleteWorkspaceFile } = await import('../services/workspace-storage.js');
      await deleteWorkspaceFile(workspaceId, deleted.storagePath).catch((error: unknown) =>
        request.log.warn({ err: error }, 'artifact file could not be removed from storage'),
      );

      return reply.status(204).send();
    },
  );
};

export default taskRoutes;
export { enqueueRun };
