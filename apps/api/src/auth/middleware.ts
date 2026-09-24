/**
 * Session resolution: turns the incoming request's cookies into
 * `request.user`, and mounts Better Auth's own handler at /api/auth/*.
 */
import type { User } from '@agent-os/types';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

import { getAuth } from './better-auth.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, or null for anonymous requests. */
    user: User | null;
  }
}

/** Convert a Fastify request into the Web `Request` Better Auth expects. */
function toWebRequest(request: FastifyRequest): Request {
  const url = new URL(request.url, `${request.protocol}://${request.headers.host}`);
  const headers = new Headers();

  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.append(key, String(value));
    }
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  return new Request(url.toString(), {
    method: request.method,
    headers,
    body: hasBody && request.body ? JSON.stringify(request.body) : undefined,
  });
}

const authPlugin: FastifyPluginAsync = async (app) => {
  const auth = getAuth();

  app.decorateRequest('user', null);

  // Better Auth owns every route under /api/auth (sign-up, sign-in, sign-out,
  // session). Fastify forwards them verbatim.
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (request, reply) => {
      const response = await auth.handler(toWebRequest(request));

      reply.status(response.status);
      response.headers.forEach((value, key) => {
        reply.header(key, value);
      });

      const text = await response.text();
      return text ? reply.send(text) : reply.send();
    },
  });

  // Resolve the session for every other request.
  app.addHook('onRequest', async (request) => {
    if (request.url.startsWith('/api/auth')) return;

    const headers = new Headers();
    const cookie = request.headers.cookie;
    if (cookie) headers.set('cookie', cookie);

    const session = await auth.api.getSession({ headers });
    request.user = session?.user ? (session.user as unknown as User) : null;
  });
};

export default fp(authPlugin, { name: 'auth' });

/** Guard for routes that need a signed-in user. */
export async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.user) {
    await reply.status(401).send({
      error: { code: 'unauthenticated', message: 'Sign in to continue.' },
    });
  }
}
