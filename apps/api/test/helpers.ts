/**
 * Test helpers.
 *
 * Integration tests need a real PostgreSQL (the workspace boundary is enforced
 * with SQL, so mocking it would test nothing). They run against
 * TEST_DATABASE_URL and are skipped when it is absent, so `pnpm test` still
 * passes on a machine with no database.
 */
import { randomUUID } from 'node:crypto';

import { runMigrations } from '@agent-os/database/migrate';
import type { FastifyInstance } from 'fastify';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const hasDatabase = Boolean(TEST_DATABASE_URL);

/** Point the process at the test database before any module reads config. */
export function applyTestEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = TEST_DATABASE_URL ?? '';
  process.env.BETTER_AUTH_SECRET =
    process.env.BETTER_AUTH_SECRET ?? 'test-secret-value-at-least-32-characters';
  process.env.BETTER_AUTH_URL = 'http://localhost:4000';
  process.env.WEB_URL = 'http://localhost:3000';
}

export async function migrateTestDatabase(): Promise<void> {
  if (!TEST_DATABASE_URL) return;
  await runMigrations(TEST_DATABASE_URL);
}

/** Remove rows created by tests. users cascades to sessions/accounts/members. */
export async function truncateAll(): Promise<void> {
  if (!TEST_DATABASE_URL) return;
  const { createDatabase, sql } = await import('@agent-os/database');
  const { db, client } = createDatabase({ connectionString: TEST_DATABASE_URL, maxConnections: 1 });
  await db.execute(
    sql`TRUNCATE workspace_members, workspaces, sessions, accounts, verifications, users CASCADE`,
  );
  await client.end({ timeout: 5 });
}

export interface TestUser {
  email: string;
  password: string;
  cookie: string;
}

/** Sign up through Better Auth and return the session cookie. */
export async function signUp(app: FastifyInstance): Promise<TestUser> {
  const email = `user-${randomUUID()}@example.test`;
  const password = 'correct-horse-battery';

  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    payload: { email, password, name: 'Test User' },
  });

  if (response.statusCode >= 400) {
    throw new Error(`sign-up failed (${response.statusCode}): ${response.body}`);
  }

  const raw = response.headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const cookie = cookies.map((entry) => entry.split(';')[0]).join('; ');

  return { email, password, cookie };
}

/** Create a workspace as the given user and return its id. */
export async function createWorkspace(
  app: FastifyInstance,
  user: TestUser,
  name = 'Test Workspace',
): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/workspaces',
    headers: { cookie: user.cookie },
    payload: { name },
  });

  if (response.statusCode !== 201) {
    throw new Error(`create workspace failed (${response.statusCode}): ${response.body}`);
  }

  return response.json().workspace.id as string;
}
