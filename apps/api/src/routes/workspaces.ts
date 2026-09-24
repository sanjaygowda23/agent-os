/**
 * Workspace CRUD (roadmap Section 16.1: "Foundation: ... auth and workspace",
 * Section 10: workspaces / workspace_members).
 */
import {
  and,
  desc,
  eq,
  getDatabase,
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
  app.delete('/api/workspaces/current', { preHandler: requireRole('owner') }, async (request, reply) => {
    const db = getDatabase();

    // requireRole('owner') admits the 'owner' role; the workspace row's
    // owner_id is the stricter check for destruction.
    if (request.workspace!.role !== 'owner') {
      return reply.status(403).send({
        error: { code: 'insufficient_role', message: 'Only the owner can delete a workspace.' },
      });
    }

    await db
      .delete(workspaces)
      .where(
        and(eq(workspaces.id, request.workspace!.id), eq(workspaces.ownerId, request.user!.id)),
      );

    return reply.status(204).send();
  });
};

export default workspaceRoutes;
