/**
 * MCP server configuration (roadmap Section 10: `integrations`; Section 3
 * Phase 3: "Configurable MCP servers").
 *
 * An integration is a configured *connection*. The tools it offers are
 * discovered at connect time and never stored — that is what Phase 3's
 * "dynamic tool discovery" means, and a server may change its tool list
 * between connections.
 *
 * Configuring one is an **admin** action. A stdio server spawns a process on
 * the agent runtime host, so this is privileged by nature; see
 * docs/security.md and ADR 0012.
 */
import { and, desc, eq, getDatabase, integrations } from '@agent-os/database';
import {
  createIntegrationSchema,
  REDACTED,
  updateIntegrationSchema,
  type Integration,
  type McpTransport,
} from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodError } from 'zod';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';
import { discoverMcpServers } from '../services/agent-runtime-client.js';

interface IntegrationParams {
  integrationId: string;
}

/** Keys whose values are credentials. */
const SECRET_KEYS = ['env', 'headers'] as const;

/**
 * Replace credential values before a config leaves the API.
 *
 * An MCP server's `env` and `headers` routinely hold API tokens. They must be
 * editable without ever being echoed back to the browser.
 */
function redactConfig(config: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = { ...config };

  for (const key of SECRET_KEYS) {
    const value = safe[key];
    if (value && typeof value === 'object') {
      safe[key] = Object.fromEntries(Object.keys(value as object).map((name) => [name, REDACTED]));
    }
  }

  return safe;
}

/** Keep the stored value wherever the client sent the redaction placeholder. */
function mergeSecrets(
  incoming: Record<string, unknown>,
  stored: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...incoming };

  for (const key of SECRET_KEYS) {
    const next = incoming[key];
    if (!next || typeof next !== 'object') continue;

    const previous = (stored[key] ?? {}) as Record<string, unknown>;
    merged[key] = Object.fromEntries(
      Object.entries(next as Record<string, unknown>).map(([name, value]) => [
        name,
        value === REDACTED ? previous[name] : value,
      ]),
    );
  }

  return merged;
}

function toPublic(row: typeof integrations.$inferSelect): Integration {
  return { ...row, config: redactConfig(row.config) } as Integration;
}

/**
 * The first specific reason a payload was refused, for the message itself.
 *
 * The schema already says exactly what is wrong - "sse and http servers need
 * a `url`" - but it used to sit in `details`, which the page does not show, so
 * all anyone saw was "Invalid integration payload."
 */
function invalidPayloadMessage(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid integration payload.';

  const field = issue.path.join('.');
  return field && issue.code !== 'custom' ? `${field}: ${issue.message}` : issue.message;
}

const integrationRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/integrations', { preHandler: requireWorkspace }, async (request) => {
    const rows = await getDatabase()
      .select()
      .from(integrations)
      .where(eq(integrations.workspaceId, request.workspace!.id))
      .orderBy(desc(integrations.createdAt));

    return { integrations: rows.map(toPublic) };
  });

  app.post('/api/integrations', { preHandler: requireRole('admin') }, async (request, reply) => {
    const parsed = createIntegrationSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: invalidPayloadMessage(parsed.error),
          details: parsed.error.flatten(),
        },
      });
    }

    const [existing] = await getDatabase()
      .select({ id: integrations.id })
      .from(integrations)
      .where(
        and(
          eq(integrations.workspaceId, request.workspace!.id),
          eq(integrations.slug, parsed.data.slug),
        ),
      )
      .limit(1);

    if (existing) {
      return reply.status(409).send({
        error: { code: 'slug_taken', message: 'An integration with that slug already exists.' },
      });
    }

    const [created] = await getDatabase()
      .insert(integrations)
      .values({
        workspaceId: request.workspace!.id,
        slug: parsed.data.slug,
        name: parsed.data.name,
        kind: 'mcp',
        transport: parsed.data.transport as McpTransport,
        config: parsed.data.config,
        enabled: parsed.data.enabled,
        createdBy: request.user!.id,
      })
      .returning();

    return reply.status(201).send({ integration: toPublic(created!) });
  });

  app.patch<{ Params: IntegrationParams }>(
    '/api/integrations/:integrationId',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const parsed = updateIntegrationSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: 'invalid_body',
            message: invalidPayloadMessage(parsed.error),
            details: parsed.error.flatten(),
          },
        });
      }

      const db = getDatabase();

      const [current] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.id, request.params.integrationId),
            eq(integrations.workspaceId, request.workspace!.id),
          ),
        )
        .limit(1);

      if (!current) {
        return reply
          .status(404)
          .send({ error: { code: 'integration_not_found', message: 'Integration not found.' } });
      }

      const [updated] = await db
        .update(integrations)
        .set({
          ...(parsed.data.name ? { name: parsed.data.name } : {}),
          ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
          // A config coming back with redaction placeholders must keep the
          // stored secrets rather than overwrite them with "__redacted__".
          ...(parsed.data.config
            ? { config: mergeSecrets(parsed.data.config, current.config) }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, current.id))
        .returning();

      return { integration: toPublic(updated!) };
    },
  );

  app.delete<{ Params: IntegrationParams }>(
    '/api/integrations/:integrationId',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const [deleted] = await getDatabase()
        .delete(integrations)
        .where(
          and(
            eq(integrations.id, request.params.integrationId),
            eq(integrations.workspaceId, request.workspace!.id),
          ),
        )
        .returning({ id: integrations.id });

      // Nothing matched: not in this workspace, or already gone. A 204 would
      // report a delete that did not happen.
      if (!deleted) {
        return reply.status(404).send({
          error: { code: 'integration_not_found', message: 'Integration not found.' },
        });
      }

      return reply.status(204).send();
    },
  );

  /**
   * Connect and list what the server currently offers, recording the outcome
   * so a broken server is visible in the UI rather than only failing at run
   * time.
   */
  app.post<{ Params: IntegrationParams }>(
    '/api/integrations/:integrationId/test',
    { preHandler: requireRole('admin') },
    async (request, reply) => {
      const db = getDatabase();

      const [integration] = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.id, request.params.integrationId),
            eq(integrations.workspaceId, request.workspace!.id),
          ),
        )
        .limit(1);

      if (!integration) {
        return reply
          .status(404)
          .send({ error: { code: 'integration_not_found', message: 'Integration not found.' } });
      }

      try {
        const [result] = await discoverMcpServers(
          [
            {
              slug: integration.slug,
              name: integration.name,
              transport: integration.transport,
              config: integration.config,
            },
          ],
          // A "test connection" must reach the server, not a cached answer.
          false,
        );

        await db
          .update(integrations)
          .set({
            status: result!.ok ? 'connected' : 'failed',
            lastError: result!.error,
            lastConnectedAt: result!.ok ? new Date() : integration.lastConnectedAt,
            toolCount: result!.toolCount,
            updatedAt: new Date(),
          })
          .where(eq(integrations.id, integration.id));

        return { result };
      } catch (error) {
        request.log.error({ err: error }, 'MCP discovery failed');
        return reply.status(503).send({
          error: {
            code: 'runtime_unavailable',
            message: 'The agent runtime is not reachable, so the server cannot be tested.',
          },
        });
      }
    },
  );
};

export default integrationRoutes;
