'use client';

/**
 * Better Auth browser client (roadmap Section 8).
 * Points at the Fastify control plane, which owns /api/auth/*.
 */
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
  basePath: '/api/auth',
  fetchOptions: { credentials: 'include' },
});

export const { signIn, signUp, signOut, useSession } = authClient;
