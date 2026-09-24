/**
 * Multi-tenant workspace boundary.
 *
 * Roadmap Section 10 defines `workspaces` as the "multi-tenant workspace
 * boundary" and Section 15 lists multi-tenancy as a system-design talking
 * point. This plugin is where that boundary is enforced: a request carrying
 * `x-workspace-id` is only scoped once the signed-in user's membership of that
 * workspace has been verified, and every workspace-owned query downstream is
 * expected to filter by `request.workspace.id`.
 */
import { and, eq, getDatabase, workspaceMembers, workspaces } from '@agent-os/database';
import { roleAtLeast, WORKSPACE_HEADER, type WorkspaceRole } from '@agent-os/types';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

export interface WorkspaceScope {
  id: string;
  slug: string;
  name: string;
  /** The requesting user's role in this workspace. */
  role: WorkspaceRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The active workspace, or null when the request is not scoped. */
    workspace: WorkspaceScope | null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const workspaceScopePlugin: FastifyPluginAsync = async (app) => {
  app.decorateRequest('workspace', null);

  app.addHook('preHandler', async (request, reply) => {
    const header = request.headers[WORKSPACE_HEADER];
    const workspaceId = Array.isArray(header) ? header[0] : header;

    if (!workspaceId) return;

    if (!request.user) {
      return reply.status(401).send({
        error: { code: 'unauthenticated', message: 'Sign in to continue.' },
      });
    }

    if (!UUID_RE.test(workspaceId)) {
      return reply.status(400).send({
        error: { code: 'invalid_workspace', message: `Malformed ${WORKSPACE_HEADER} header.` },
      });
    }

    const db = getDatabase();
    const [row] = await db
      .select({
        id: workspaces.id,
        slug: workspaces.slug,
        name: workspaces.name,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, request.user.id),
        ),
      )
      .limit(1);

    // A non-member gets 404, not 403: workspace existence is itself tenant
    // information.
    if (!row) {
      return reply.status(404).send({
        error: { code: 'workspace_not_found', message: 'Workspace not found.' },
      });
    }

    request.workspace = { ...row, role: row.role as WorkspaceRole };
  });
};

export default fp(workspaceScopePlugin, { name: 'workspace-scope', dependencies: ['auth'] });

/** Guard for routes that must run inside a workspace. */
export async function requireWorkspace(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!request.user) {
    await reply.status(401).send({
      error: { code: 'unauthenticated', message: 'Sign in to continue.' },
    });
    return;
  }
  if (!request.workspace) {
    await reply.status(400).send({
      error: {
        code: 'workspace_required',
        message: `Send the active workspace in the ${WORKSPACE_HEADER} header.`,
      },
    });
  }
}

/** Guard factory for routes that need a minimum role. */
export function requireRole(minimum: WorkspaceRole) {
  return async function roleGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    await requireWorkspace(request, reply);
    if (reply.sent) return;

    if (!roleAtLeast(request.workspace!.role, minimum)) {
      await reply.status(403).send({
        error: {
          code: 'insufficient_role',
          message: `This action requires the ${minimum} role or higher.`,
        },
      });
    }
  };
}
