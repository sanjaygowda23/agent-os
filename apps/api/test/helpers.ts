/**
 * Test helpers.
 *
 * Integration tests need a real PostgreSQL (the workspace boundary is enforced
 * with SQL, so mocking it would test nothing). They run against
 * TEST_DATABASE_URL and are skipped when it is absent, so `pnpm test` still
 * passes on a machine with no database.
 *
 * `truncateAll` below empties the database with CASCADE. Read that sentence
 * again before pointing TEST_DATABASE_URL anywhere: this suite destroys every
 * row in whatever database it is given. It has done so to a development
 * database once, because the variable is named for what the suite *expects*
 * rather than what it *enforces*. `assertDisposable` now enforces it.
 *
 * Create the database it wants with `pnpm db:test:create`.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { runMigrations } from '@agent-os/database/migrate';
import type { FastifyInstance } from 'fastify';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const hasDatabase = Boolean(TEST_DATABASE_URL);

/** Where the local storage backend writes during tests; a fresh one per run. */
export const TEST_DATA_DIR = mkdtempSync(join(tmpdir(), 'agent-os-test-files-'));

/**
 * The real DATABASE_URL, captured at import.
 *
 * `applyTestEnv` overwrites `process.env.DATABASE_URL` with
 * `TEST_DATABASE_URL`, so reading it later would always compare a value with
 * itself and the guard below would fire on every run. This module is imported
 * before any test calls `applyTestEnv`, so this is the value from the
 * environment or .env.
 */
const DEVELOPMENT_DATABASE_URL = (() => {
  const fromEnv = process.env.DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;

  // vitest does not load .env, so in a bare run there is nothing in the
  // environment to compare against. Read it, or the most dangerous case -
  // someone pasting their development URL - is the one case left unguarded.
  try {
    const match = /^\s*DATABASE_URL\s*=\s*(.*)$/m.exec(
      readFileSync(resolve(import.meta.dirname, '../../../.env'), 'utf8'),
    );
    return match?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '';
  } catch {
    return '';
  }
})();

/** Compare two connection strings by what they actually address. */
function sameDatabase(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return (
      left.hostname === right.hostname &&
      (left.port || '5432') === (right.port || '5432') &&
      left.pathname === right.pathname
    );
  } catch {
    // Unparseable: fall back to a literal comparison rather than assuming
    // they differ, because assuming they differ is the dangerous direction.
    return a.trim() === b.trim();
  }
}

/**
 * Refuse to run against a database that is not disposable.
 *
 * Two rules, both learned the hard way:
 *
 * 1. TEST_DATABASE_URL must not address the same database as DATABASE_URL.
 *    Passing the development URL is the obvious mistake, and `TRUNCATE …
 *    CASCADE` makes it unrecoverable — it walks the foreign keys out of
 *    `workspaces` and empties agents, runs, conversations, workflows and
 *    everything else on the way.
 * 2. The database name must look like a test database. A typo that happens
 *    to name a real database elsewhere would pass rule 1.
 *
 * Throwing here fails the suite loudly. That is the point: a suite that
 * cannot find a safe database must not quietly find an unsafe one.
 */
export function assertDisposable(): void {
  if (!TEST_DATABASE_URL) return;

  if (DEVELOPMENT_DATABASE_URL && sameDatabase(TEST_DATABASE_URL, DEVELOPMENT_DATABASE_URL)) {
    throw new Error(
      [
        'TEST_DATABASE_URL points at the same database as DATABASE_URL.',
        '',
        'This suite runs TRUNCATE ... CASCADE, which would empty every table',
        'in it - agents, runs, conversations, workflows, the lot.',
        '',
        'Create a throwaway database instead:',
        '',
        '  pnpm db:test:create',
        '  TEST_DATABASE_URL=postgresql://agentos:agentos@localhost:55432/agentos_test pnpm --filter @agent-os/api test',
      ].join('\n'),
    );
  }

  const name = (() => {
    try {
      return new URL(TEST_DATABASE_URL).pathname.replace(/^\//, '');
    } catch {
      return '';
    }
  })();

  if (name && !/test/i.test(name)) {
    throw new Error(
      [
        `TEST_DATABASE_URL names the database "${name}", which does not look disposable.`,
        '',
        'This suite empties it with TRUNCATE ... CASCADE. Name it something',
        'containing "test" to confirm that is what you want, e.g. agentos_test.',
      ].join('\n'),
    );
  }
}

/** A variable from the environment, or from the repo's .env, which vitest does not load. */
function fromEnvFile(name: string): string {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv;
  try {
    const match = new RegExp(`^\\s*${name}\\s*=\\s*(.*)$`, 'm').exec(
      readFileSync(resolve(import.meta.dirname, '../../../.env'), 'utf8'),
    );
    return match?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '';
  } catch {
    return '';
  }
}

/**
 * The development Redis, but database 15.
 *
 * Scheduling a task writes to the same queue the running worker reads. The
 * tests shared database 0 with it, so test schedules sat in the live queue -
 * harmless only because the worker skips tasks it cannot find. Same host and
 * port as development, so there is nothing extra to run.
 */
function testRedisUrl(): string {
  const url = new URL(
    fromEnvFile('TEST_REDIS_URL') || fromEnvFile('REDIS_URL') || 'redis://localhost:6379',
  );
  if (!process.env.TEST_REDIS_URL) url.pathname = '/15';
  return url.toString();
}

/** Point the process at the test database before any module reads config. */
export function applyTestEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = TEST_DATABASE_URL ?? '';
  process.env.REDIS_URL = testRedisUrl();
  // Always the local backend, in a throwaway directory. .env may select S3,
  // and a test that writes or deletes files must not reach a real bucket.
  process.env.STORAGE_BACKEND = 'local';
  process.env.TOOLS_DATA_DIR = TEST_DATA_DIR;
  process.env.BETTER_AUTH_SECRET =
    process.env.BETTER_AUTH_SECRET ?? 'test-secret-value-at-least-32-characters';
  process.env.BETTER_AUTH_URL = 'http://localhost:4000';
  process.env.WEB_URL = 'http://localhost:3000';
}

export async function migrateTestDatabase(): Promise<void> {
  if (!TEST_DATABASE_URL) return;
  // Before migrating, not just before truncating: running migrations against
  // someone's real database is its own kind of bad day.
  assertDisposable();
  await runMigrations(TEST_DATABASE_URL);
}

/**
 * Remove rows created by tests.
 *
 * CASCADE reaches far beyond the six tables named: every table with a foreign
 * key to `workspaces` or `users` is emptied too. Guarded, because this is the
 * statement that makes a wrong TEST_DATABASE_URL unrecoverable.
 */
export async function truncateAll(): Promise<void> {
  if (!TEST_DATABASE_URL) return;
  assertDisposable();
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
