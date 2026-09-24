/**
 * Liveness and readiness. Used by the Docker Compose healthcheck
 * (infrastructure/docker/docker-compose.yml).
 */
import { getDatabase, sql } from '@agent-os/database';
import type { FastifyPluginAsync } from 'fastify';

import { runtimeHealth } from '../services/agent-runtime-client.js';

const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () => ({ status: 'ok', service: 'api' }));

  app.get('/health/ready', async (_request, reply) => {
    try {
      await getDatabase().execute(sql`SELECT 1`);
    } catch (error) {
      app.log.error({ err: error }, 'readiness check failed');
      return reply.status(503).send({ status: 'degraded', database: 'unreachable' });
    }

    // The agent runtime being down does not make the control plane unready -
    // workspaces, agents and history all still work. It is reported so the
    // cause of a failing run is visible in one place.
    const runtime = await runtimeHealth();

    return {
      status: 'ok',
      database: 'ok',
      agentRuntime: runtime.ok ? 'ok' : 'unreachable',
    };
  });
};

export default healthRoutes;
