/**
 * Human-in-the-loop approvals (roadmap Section 7; Section 3 Phase 7).
 *
 * A run pauses at a gated tool call and waits here. Two audiences:
 *
 * - **people**, through `/api/approvals`, who see what is waiting and decide
 * - **the runtime**, through `/internal/approvals`, which creates the request
 *   and polls for the outcome
 *
 * The decision is bound to a `tool_call_id`, so approving one call can never
 * authorise a different one.
 */
import { and, approvals, desc, eq, getDatabase, runs, sql } from '@agent-os/database';
import { decideApprovalSchema, type Approval } from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import { requireInternalToken } from './internal.js';

interface ApprovalParams {
  approvalId: string;
}

const approvalRoutes: FastifyPluginAsync = async (app) => {
  /** What is waiting for a decision. */
  app.get('/api/approvals', { preHandler: requireWorkspace }, async (request) => {
    const query = request.query as { status?: string } | undefined;
    const db = getDatabase();

    const conditions = [eq(approvals.workspaceId, request.workspace!.id)];
    if (query?.status === 'pending') conditions.push(eq(approvals.status, 'pending'));

    const rows = await db
      .select()
      .from(approvals)
      .where(and(...conditions))
      .orderBy(desc(approvals.createdAt))
      .limit(100);

    return { approvals: rows as Approval[] };
  });

  /**
   * Approve or deny a pending call.
   *
   * `member` is enough: an approver is the person supervising the agent, and
   * requiring `admin` would make routine supervision an administrative act.
   */
  app.post<{ Params: ApprovalParams }>(
    '/api/approvals/:approvalId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const parsed = decideApprovalSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid decision payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const db = getDatabase();

      // Conditional on status still being 'pending', so two reviewers racing
      // cannot both decide it — the second gets a 409 rather than silently
      // overwriting the first.
      const [decided] = await db
        .update(approvals)
        .set({
          status: parsed.data.approved ? 'approved' : 'denied',
          reason: parsed.data.reason ?? null,
          decidedBy: request.user!.id,
          decidedAt: new Date(),
        })
        .where(
          and(
            eq(approvals.id, request.params.approvalId),
            eq(approvals.workspaceId, request.workspace!.id),
            eq(approvals.status, 'pending'),
          ),
        )
        .returning();

      if (!decided) {
        const [existing] = await db
          .select({ status: approvals.status })
          .from(approvals)
          .where(
            and(
              eq(approvals.id, request.params.approvalId),
              eq(approvals.workspaceId, request.workspace!.id),
            ),
          )
          .limit(1);

        if (!existing) {
          return reply
            .status(404)
            .send({ error: { code: 'approval_not_found', message: 'Approval not found.' } });
        }

        return reply.status(409).send({
          error: {
            code: 'already_decided',
            message: `This request is already ${existing.status}.`,
          },
        });
      }

      // The run goes back to 'running'; the runtime's next poll unblocks it.
      await db
        .update(runs)
        .set({ status: 'running' })
        .where(and(eq(runs.id, decided.runId), eq(runs.status, 'awaiting_approval')));

      return { approval: decided };
    },
  );
};

export default approvalRoutes;

/**
 * The runtime-facing half. Registered separately because these carry no user
 * session — they are authorised by the shared internal token (ADR 0010).
 */
export const internalApprovalRoutes: FastifyPluginAsync = async (app) => {
  // On every route in this plugin, and at plugin scope rather than per route,
  // so a route added here later cannot be left open by omission. These three
  // shipped without it: anyone who could reach the API could mark any run as
  // awaiting approval, or expire a pending approval and stall the run behind
  // it. The runtime already sends the token; only unauthenticated callers
  // are affected.
  app.addHook('preHandler', requireInternalToken);

  app.post('/internal/approvals', async (request, reply) => {
    const { internalApprovalSchema } = await import('@agent-os/types');
    const parsed = internalApprovalSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: 'invalid_body', message: 'Invalid approval payload.' },
      });
    }

    const db = getDatabase();
    const expiresAt = new Date(Date.now() + parsed.data.timeoutSeconds * 1000);

    // A retried tool call must reuse its existing request rather than opening
    // a second one for the same invocation.
    const [created] = await db
      .insert(approvals)
      .values({
        workspaceId: parsed.data.workspaceId,
        runId: parsed.data.runId,
        toolCallId: parsed.data.toolCallId,
        toolName: parsed.data.toolName,
        arguments: parsed.data.arguments,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [approvals.runId, approvals.toolCallId],
        set: { expiresAt },
      })
      .returning({ id: approvals.id });

    // Section 12: a paused run should read as paused, not as stuck.
    await db
      .update(runs)
      .set({ status: 'awaiting_approval' })
      .where(eq(runs.id, parsed.data.runId));

    return reply.status(201).send({ approvalId: created!.id });
  });

  app.get<{ Params: ApprovalParams }>('/internal/approvals/:approvalId', async (request, reply) => {
    const db = getDatabase();

    // Expire on read, so a request nobody answered does not sit pending
    // forever just because no sweeper ran.
    await db
      .update(approvals)
      .set({ status: 'expired' })
      .where(
        and(
          eq(approvals.id, request.params.approvalId),
          eq(approvals.status, 'pending'),
          sql`${approvals.expiresAt} < now()`,
        ),
      );

    const [approval] = await db
      .select()
      .from(approvals)
      .where(eq(approvals.id, request.params.approvalId))
      .limit(1);

    if (!approval) {
      return reply
        .status(404)
        .send({ error: { code: 'approval_not_found', message: 'Approval not found.' } });
    }

    return {
      status: approval.status,
      reason: approval.reason,
      decidedBy: approval.decidedBy,
    };
  });

  app.post<{ Params: ApprovalParams }>(
    '/internal/approvals/:approvalId/expire',
    async (request) => {
      await getDatabase()
        .update(approvals)
        .set({ status: 'expired' })
        .where(and(eq(approvals.id, request.params.approvalId), eq(approvals.status, 'pending')));

      return { status: 'expired' };
    },
  );
};
