/**
 * Workspace CRUD (roadmap Section 16.1: "Foundation: ... auth and workspace",
 * Section 10: workspaces / workspace_members).
 */
import {
  and,
  desc,
  eq,
  getDatabase,
  tasks,
  workspaceMembers,
  workspaces,
  type Database,
} from '@agent-os/database';
import {
  createWorkspaceSchema,
  updateWorkspaceSchema,
  type WorkspaceRole,
  type WorkspaceWithRole,
} from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireUser } from '../auth/middleware.js';
import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Find a free slug by appending -2, -3, ... when the base is taken. */
async function uniqueSlug(db: Database, base: string): Promise<string> {
  const root = base || 'workspace';
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? root : `${root}-${attempt + 1}`;
    const [existing] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.slug, candidate))
      .limit(1);
    if (!existing) return candidate;
  }
  return `${root}-${Date.now()}`;
}

const workspaceRoutes: FastifyPluginAsync = async (app) => {
  /** Every workspace the signed-in user belongs to. */
  app.get('/api/workspaces', { preHandler: requireUser }, async (request) => {
    const db = getDatabase();
    const rows = await db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        ownerId: workspaces.ownerId,
        createdAt: workspaces.createdAt,
        updatedAt: workspaces.updatedAt,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, request.user!.id))
      .orderBy(desc(workspaces.createdAt));

    return {
      workspaces: rows.map((row) => ({ ...row, role: row.role as WorkspaceRole })),
    } satisfies { workspaces: WorkspaceWithRole[] };
  });

  /** Create a workspace; the creator becomes its owner member. */
  app.post('/api/workspaces', { preHandler: requireUser }, async (request, reply) => {
    const parsed = createWorkspaceSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid workspace payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    const db = getDatabase();
    const userId = request.user!.id;
    const slug = await uniqueSlug(db, parsed.data.slug ?? slugify(parsed.data.name));

    // Workspace and owner membership must land together, or the creator would
    // be locked out of the workspace they just made.
    const created = await db.transaction(async (tx) => {
      const [workspace] = await tx
        .insert(workspaces)
        .values({ name: parsed.data.name, slug, ownerId: userId })
        .returning();

      await tx.insert(workspaceMembers).values({
        workspaceId: workspace!.id,
        userId,
        role: 'owner',
      });

      return workspace!;
    });

    return reply.status(201).send({ workspace: { ...created, role: 'owner' as const } });
  });

  /** The active workspace, resolved by the workspace-scope plugin. */
  app.get('/api/workspaces/current', { preHandler: requireWorkspace }, async (request) => {
    return { workspace: request.workspace };
  });

  /** Rename the active workspace. */
  app.patch(
    '/api/workspaces/current',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const parsed = updateWorkspaceSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid workspace payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const db = getDatabase();
      const [updated] = await db
        .update(workspaces)
        .set({ name: parsed.data.name, updatedAt: new Date() })
        .where(eq(workspaces.id, request.workspace!.id))
        .returning();

      return { workspace: { ...updated!, role: request.workspace!.role } };
    },
  );

  /** Delete the active workspace. Owner only. */
  app.delete(
    '/api/workspaces/current',
    { preHandler: requireRole('owner') },
    async (request, reply) => {
      const db = getDatabase();

      // requireRole('owner') admits the 'owner' role; the workspace row's
      // owner_id is the stricter check for destruction.
      if (request.workspace!.role !== 'owner') {
        return reply.status(403).send({
          error: { code: 'insufficient_role', message: 'Only the owner can delete a workspace.' },
        });
      }

      const workspaceId = request.workspace!.id;

      // Read before the delete: the tasks cascade with the workspace, and after
      // that nothing names the schedules that belonged to them.
      const scheduled = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.kind, 'scheduled')));

      const [deleted] = await db
        .delete(workspaces)
        .where(and(eq(workspaces.id, workspaceId), eq(workspaces.ownerId, request.user!.id)))
        .returning({ id: workspaces.id });

      // The role said owner but the row names someone else: nothing was deleted,
      // and a 204 would say otherwise.
      if (!deleted) {
        return reply.status(403).send({
          error: { code: 'insufficient_role', message: 'Only the owner can delete a workspace.' },
        });
      }

      // Everything outside Postgres, after the rows are gone. None of it can
      // undo the delete, so a failure is logged rather than returned: the
      // workspace is deleted either way, and the next API start reconciles any
      // schedule left behind.
      const { removeSchedule } = await import('../services/queue.js');
      const { deleteAllWorkspaceFiles } = await import('../services/workspace-storage.js');

      await Promise.all(
        scheduled.map((task) =>
          removeSchedule(task.id).catch((error: unknown) =>
            request.log.warn({ err: error, taskId: task.id }, 'could not remove task schedule'),
          ),
        ),
      );

      await deleteAllWorkspaceFiles(workspaceId)
        .then((files) => request.log.info({ workspaceId, files }, 'workspace files removed'))
        .catch((error: unknown) =>
          request.log.error({ err: error, workspaceId }, 'workspace files could not be removed'),
        );

      return reply.status(204).send();
    },
  );
};

export default workspaceRoutes;
