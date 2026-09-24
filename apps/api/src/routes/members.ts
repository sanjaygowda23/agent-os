/**
 * Workspace membership and roles (roadmap Section 10: workspace_members).
 *
 * Every query here filters by `request.workspace.id`, which the workspace-scope
 * plugin has already verified the caller belongs to.
 */
import { and, eq, getDatabase, users, workspaceMembers } from '@agent-os/database';
import { addMemberSchema, updateMemberSchema, type WorkspaceRole } from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';

interface MemberParams {
  memberId: string;
}

const memberRoutes: FastifyPluginAsync = async (app) => {
  /** List members of the active workspace. */
  app.get('/api/workspaces/current/members', { preHandler: requireWorkspace }, async (request) => {
    const db = getDatabase();
    const rows = await db
      .select({
        id: workspaceMembers.id,
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: workspaceMembers.role,
        createdAt: workspaceMembers.createdAt,
        updatedAt: workspaceMembers.updatedAt,
        userEmail: users.email,
        userName: users.name,
        userImage: users.image,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, request.workspace!.id));

    return {
      members: rows.map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        userId: row.userId,
        role: row.role as WorkspaceRole,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        user: {
          id: row.userId,
          email: row.userEmail,
          name: row.userName,
          image: row.userImage,
        },
      })),
    };
  });

  /**
   * Add an existing user to the active workspace by email.
   *
   * Section 14 rules out enterprise SSO and Section 3 lists no invitation
   * email flow, so this attaches an account that already exists rather than
   * sending an invite.
   */
  app.post(
    '/api/workspaces/current/members',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const parsed = addMemberSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid member payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const db = getDatabase();
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, parsed.data.email))
        .limit(1);

      if (!user) {
        return reply.status(404).send({
          error: {
            code: 'user_not_found',
            message: 'No account with that email. They need to sign up first.',
          },
        });
      }

      const [existing] = await db
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, request.workspace!.id),
            eq(workspaceMembers.userId, user.id),
          ),
        )
        .limit(1);

      if (existing) {
        return reply.status(409).send({
          error: { code: 'already_member', message: 'That user is already a member.' },
        });
      }

      const [member] = await db
        .insert(workspaceMembers)
        .values({
          workspaceId: request.workspace!.id,
          userId: user.id,
          role: parsed.data.role,
        })
        .returning();

      return reply.status(201).send({ member });
    },
  );

  /** Change a member's role. The owner's role cannot be reassigned. */
  app.patch<{ Params: MemberParams }>(
    '/api/workspaces/current/members/:memberId',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const parsed = updateMemberSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: 'Invalid role payload.',
            details: parsed.error.flatten(),
          },
        });
      }

      const db = getDatabase();
      const [target] = await db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.id, request.params.memberId),
            eq(workspaceMembers.workspaceId, request.workspace!.id),
          ),
        )
        .limit(1);

      if (!target) {
        return reply.status(404).send({
          error: { code: 'member_not_found', message: 'Member not found.' },
        });
      }

      if (target.role === 'owner') {
        return reply.status(403).send({
          error: { code: 'owner_immutable', message: "The owner's role cannot be changed." },
        });
      }

      const [updated] = await db
        .update(workspaceMembers)
        .set({ role: parsed.data.role, updatedAt: new Date() })
        .where(
          and(
            eq(workspaceMembers.id, request.params.memberId),
            eq(workspaceMembers.workspaceId, request.workspace!.id),
          ),
        )
        .returning();

      return { member: updated };
    },
  );

  /** Remove a member. The owner cannot be removed. */
  app.delete<{ Params: MemberParams }>(
    '/api/workspaces/current/members/:memberId',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const db = getDatabase();
      const [target] = await db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.id, request.params.memberId),
            eq(workspaceMembers.workspaceId, request.workspace!.id),
          ),
        )
        .limit(1);

      if (!target) {
        return reply.status(404).send({
          error: { code: 'member_not_found', message: 'Member not found.' },
        });
      }

      if (target.role === 'owner') {
        return reply.status(403).send({
          error: { code: 'owner_immutable', message: 'The owner cannot be removed.' },
        });
      }

      await db
        .delete(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.id, request.params.memberId),
            eq(workspaceMembers.workspaceId, request.workspace!.id),
          ),
        );

      return reply.status(204).send();
    },
  );
};

export default memberRoutes;
