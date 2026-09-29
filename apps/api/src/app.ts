/**
 * Fastify application factory (roadmap Section 2: "API Gateway / Control
 * Plane", Section 8: Node.js + Fastify).
 *
 * Kept separate from server.ts so tests can build an app without binding a
 * port.
 */
import { getServerEnv } from '@agent-os/config';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { MAX_UPLOAD_BYTES } from '@agent-os/types';
import Fastify, { type FastifyInstance } from 'fastify';

import authPlugin from './auth/middleware.js';
import workspaceScopePlugin from './plugins/workspace-scope.js';
import agentRoutes from './routes/agents.js';
import approvalRoutes, { internalApprovalRoutes } from './routes/approvals.js';
import conversationRoutes from './routes/conversations.js';
import documentRoutes from './routes/documents.js';
import fileRoutes from './routes/files.js';
import healthRoutes from './routes/health.js';
import integrationRoutes from './routes/integrations.js';
import internalRoutes from './routes/internal.js';
import memberRoutes from './routes/members.js';
import runRoutes from './routes/runs.js';
import taskRoutes from './routes/tasks.js';
import uploadRoutes from './routes/uploads.js';
import workflowRoutes from './routes/workflows.js';
import workspaceRoutes from './routes/workspaces.js';

export async function buildApp(): Promise<FastifyInstance> {
  const env = getServerEnv();

  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'production' ? 'info' : 'debug',
      transport:
        env.NODE_ENV === 'development'
          ? {
              target: 'pino-pretty',
              options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
            }
          : undefined,
    },
    trustProxy: true,
  });

  await app.register(cors, {
    origin: [env.WEB_URL],
    credentials: true,
    allowedHeaders: ['content-type', 'authorization', 'x-workspace-id'],
  });

  // Section 3 Phase 4: document uploads, and chat attachments.
  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  await app.register(authPlugin);
  await app.register(workspaceScopePlugin);

  await app.register(healthRoutes);
  await app.register(workspaceRoutes);
  await app.register(memberRoutes);
  await app.register(agentRoutes);
  await app.register(conversationRoutes);
  await app.register(runRoutes);
  await app.register(documentRoutes);
  await app.register(integrationRoutes);
  await app.register(approvalRoutes);
  await app.register(taskRoutes);
  await app.register(uploadRoutes);
  await app.register(fileRoutes);
  await app.register(workflowRoutes);
  // Not under /api: called by the runtime, authorised by a shared secret.
  await app.register(internalRoutes);
  await app.register(internalApprovalRoutes);

  app.setNotFoundHandler(async (_request, reply) =>
    reply.status(404).send({ error: { code: 'not_found', message: 'Route not found.' } }),
  );

  app.setErrorHandler(async (error: unknown, request, reply) => {
    request.log.error({ err: error }, 'unhandled request error');

    const status =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? ((error as { statusCode?: number }).statusCode ?? 500)
        : 500;
    return reply.status(status).send({
      error: {
        code: status === 500 ? 'internal_error' : 'request_error',
        message:
          status === 500
            ? 'Something went wrong.'
            : error instanceof Error
              ? error.message
              : 'Request failed.',
      },
    });
  });

  return app;
}
