/**
 * Runs (roadmap Section 10: `runs`, `run_events`; Section 3 Phase 1:
 * streaming, tool calling, run management, run cancellation, token and
 * estimated cost tracking).
 *
 * `POST /api/runs` is the seam between the control plane and the execution
 * plane (Section 2). It relays the runtime's SSE stream to the browser while
 * persisting every event, so the Section 12 live timeline and the stored
 * timeline are the same thing.
 */
import {
  and,
  asc,
  desc,
  eq,
  getDatabase,
  agents,
  approvals,
  conversations,
  gt,
  messages,
  runEvents,
  runs,
} from '@agent-os/database';
import { startRunSchema } from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import { cancelRun } from '../services/agent-runtime-client.js';
import { enqueueRun } from '../services/queue.js';

interface RunParams {
  runId: string;
}

/** How often the tail looks for new events. */
const STREAM_POLL_MS = 400;

/**
 * A single stream is capped so an abandoned browser tab cannot hold a
 * connection open indefinitely. Clients reconnect with Last-Event-ID.
 */
const STREAM_MAX_MS = 10 * 60 * 1000;

const runRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Start a run and stream its timeline.
   *
   * Runs inline in Step 2. Step 8 moves execution onto BullMQ + apps/worker,
   * at which point this endpoint enqueues and the client subscribes to the
   * same events instead of receiving them from this request.
   */
  /**
   * Start a run.
   *
   * Creates the records, enqueues the job and returns immediately. Execution
   * happens in `apps/worker` (Section 2's execution plane), which is what
   * makes two things possible that an inline HTTP stream could not: a run that
   * pauses for a human approval, and a run that outlives the request.
   *
   * The client watches it with `GET /api/runs/:runId/stream`.
   */
  app.post('/api/runs', { preHandler: requireRole('member') }, async (request, reply) => {
    const parsed = startRunSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid run payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    const db = getDatabase();
    const workspaceId = request.workspace!.id;

    const [agent] = await db
      .select()
      .from(agents)
      .where(and(eq(agents.id, parsed.data.agentId), eq(agents.workspaceId, workspaceId)))
      .limit(1);

    if (!agent) {
      return reply
        .status(404)
        .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
    }

    // --- conversation: reuse or open one -----------------------------------
    let conversationId: string;

    if (parsed.data.conversationId) {
      const [conversation] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, parsed.data.conversationId),
            eq(conversations.workspaceId, workspaceId),
          ),
        )
        .limit(1);

      if (!conversation) {
        return reply.status(404).send({
          error: { code: 'conversation_not_found', message: 'Conversation not found.' },
        });
      }

      conversationId = conversation.id;
    } else {
      const [created] = await db
        .insert(conversations)
        .values({
          workspaceId,
          agentId: agent.id,
          title: parsed.data.message.slice(0, 80),
          createdBy: request.user!.id,
        })
        .returning({ id: conversations.id });

      conversationId = created!.id;
    }

    await db.insert(messages).values({
      workspaceId,
      conversationId,
      role: 'user',
      content: parsed.data.message,
    });

    const [run] = await db
      .insert(runs)
      .values({
        workspaceId,
        agentId: agent.id,
        conversationId,
        status: 'queued',
        model: agent.model,
        input: parsed.data.message,
        createdBy: request.user!.id,
      })
      .returning({ id: runs.id });

    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));

    try {
      await enqueueRun(run!.id, workspaceId);
    } catch (error) {
      // The run row exists but nothing will pick it up, which would look like
      // a run stuck at 'queued' forever. Mark it failed and say why.
      request.log.error({ err: error, runId: run!.id }, 'could not enqueue run');

      await db
        .update(runs)
        .set({
          status: 'failed',
          error: 'The task queue is not reachable, so the run was never started.',
          finishedAt: new Date(),
        })
        .where(eq(runs.id, run!.id));

      return reply.status(503).send({
        error: {
          code: 'queue_unavailable',
          message: 'The task queue is not reachable, so the run could not be started.',
        },
      });
    }

    return reply.status(202).send({ runId: run!.id, conversationId });
  });

  /**
   * Watch a run's timeline as it happens (Section 12: live execution timeline;
   * Section 3 Phase 7: real-time run timeline).
   *
   * Tails `run_events` rather than proxying the runtime's stream, because the
   * run is executing in the worker, not in this request. That also means a
   * client can join late, reconnect, or watch a run someone else started, and
   * still see the whole timeline — the events are already durable.
   */
  app.get<{ Params: RunParams }>(
    '/api/runs/:runId/stream',
    { preHandler: requireWorkspace },
    async (request, reply) => {
      const db = getDatabase();
      const workspaceId = request.workspace!.id;

      const [run] = await db
        .select({ id: runs.id, status: runs.status })
        .from(runs)
        .where(and(eq(runs.id, request.params.runId), eq(runs.workspaceId, workspaceId)))
        .limit(1);

      if (!run) {
        return reply
          .status(404)
          .send({ error: { code: 'run_not_found', message: 'Run not found.' } });
      }

      // Writing the head straight to the raw socket skips Fastify's reply
      // lifecycle, and with it @fastify/cors's onSend hook - so the headers it
      // already computed are carried over by hand. Without this the browser
      // rejects the stream cross-origin and the live timeline never starts,
      // while every non-streaming route looks fine.
      reply.raw.writeHead(200, {
        ...(reply.getHeaders() as Record<string, string>),
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      // Resume support: a reconnecting client sends the last seq it saw.
      const lastEventId = Number(request.headers['last-event-id'] ?? -1);
      let cursor = Number.isFinite(lastEventId) ? lastEventId : -1;

      let open = true;
      request.raw.on('close', () => {
        open = false;
      });

      const deadline = Date.now() + STREAM_MAX_MS;

      try {
        while (open && Date.now() < deadline) {
          const events = await db
            .select()
            .from(runEvents)
            .where(and(eq(runEvents.runId, run.id), gt(runEvents.seq, cursor)))
            .orderBy(asc(runEvents.seq))
            .limit(200);

          for (const event of events) {
            cursor = event.seq;
            reply.raw.write(
              `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify({
                seq: event.seq,
                type: event.type,
                data: event.data,
              })}\n\n`,
            );
          }

          const terminal = events.find((event) =>
            ['run_completed', 'run_failed', 'run_cancelled'].includes(event.type),
          );
          if (terminal) break;

          // A comment frame keeps proxies from closing an idle connection.
          if (events.length === 0) reply.raw.write(': keep-alive\n\n');

          await new Promise((done) => setTimeout(done, STREAM_POLL_MS));
        }
      } catch (error) {
        request.log.error({ err: error, runId: run.id }, 'run stream failed');
      } finally {
        reply.raw.end();
      }

      return reply;
    },
  );

  app.get('/api/runs', { preHandler: requireWorkspace }, async (request) => {
    const agentId = (request.query as { agentId?: string } | undefined)?.agentId;

    const where = agentId
      ? and(eq(runs.workspaceId, request.workspace!.id), eq(runs.agentId, agentId))
      : eq(runs.workspaceId, request.workspace!.id);

    const rows = await getDatabase()
      .select()
      .from(runs)
      .where(where)
      .orderBy(desc(runs.createdAt))
      .limit(100);

    return { runs: rows };
  });

  app.get<{ Params: RunParams }>(
    '/api/runs/:runId',
    { preHandler: requireWorkspace },
    async (request, reply) => {
      const [run] = await getDatabase()
        .select()
        .from(runs)
        .where(
          and(eq(runs.id, request.params.runId), eq(runs.workspaceId, request.workspace!.id)),
        )
        .limit(1);

      if (!run) {
        return reply
          .status(404)
          .send({ error: { code: 'run_not_found', message: 'Run not found.' } });
      }

      return { run };
    },
  );

  /** The stored execution timeline (Section 10, Section 12). */
  app.get<{ Params: RunParams }>(
    '/api/runs/:runId/events',
    { preHandler: requireWorkspace },
    async (request, reply) => {
      const db = getDatabase();

      const [run] = await db
        .select({ id: runs.id })
        .from(runs)
        .where(
          and(eq(runs.id, request.params.runId), eq(runs.workspaceId, request.workspace!.id)),
        )
        .limit(1);

      if (!run) {
        return reply
          .status(404)
          .send({ error: { code: 'run_not_found', message: 'Run not found.' } });
      }

      const events = await db
        .select()
        .from(runEvents)
        .where(eq(runEvents.runId, run.id))
        .orderBy(asc(runEvents.seq));

      return { events };
    },
  );

  /** Phase 1: run cancellation. */
  app.post<{ Params: RunParams }>(
    '/api/runs/:runId/cancel',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const db = getDatabase();

      const [run] = await db
        .select({ id: runs.id, status: runs.status, workflowId: runs.workflowId })
        .from(runs)
        .where(
          and(eq(runs.id, request.params.runId), eq(runs.workspaceId, request.workspace!.id)),
        )
        .limit(1);

      if (!run) {
        return reply
          .status(404)
          .send({ error: { code: 'run_not_found', message: 'Run not found.' } });
      }

      if (run.status === 'awaiting_approval' && run.workflowId) {
        // A workflow pauses in the API's workflow executor, not in the
        // runtime, and that executor does not yet observe cancellation: it
        // would resume and overwrite the status. Denying is the way to stop
        // it at this step until workflows support cancel.
        return reply.status(409).send({
          error: {
            code: 'workflow_awaiting_approval',
            message: 'A workflow waiting for approval cannot be cancelled yet. Deny the approval to stop it.',
          },
        });
      }

      // An agent run paused for approval is still in flight in the runtime,
      // which ends the wait as soon as the cancel arrives.
      const cancellable = ['running', 'queued', 'awaiting_approval'];
      if (!cancellable.includes(run.status)) {
        return reply.status(409).send({
          error: { code: 'run_not_active', message: `Run is already ${run.status}.` },
        });
      }

      const accepted = await cancelRun(run.id);

      // Close anything this run was waiting on, so it stops showing as
      // pending and can no longer be approved. Conditional on 'pending', so a
      // decision that landed first is kept as made.
      await db
        .update(approvals)
        .set({ status: 'cancelled', decidedAt: new Date() })
        .where(and(eq(approvals.runId, run.id), eq(approvals.status, 'pending')));

      // The runtime does not know this run - it finished or died between our
      // read and the cancel. Mark it cancelled so it cannot hang at 'running'.
      if (!accepted) {
        await db
          .update(runs)
          .set({ status: 'cancelled', finishedAt: new Date() })
          .where(eq(runs.id, run.id));
      }

      return { runId: run.id, cancelling: accepted };
    },
  );
};

export default runRoutes;
