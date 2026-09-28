/**
 * Central environment configuration.
 *
 * Roadmap Section 13 lists specific free/low-cost hosts (Neon/Supabase,
 * Upstash, R2, Vercel, OpenRouter). Nothing in the codebase reads those
 * choices directly — everything goes through this module, so a provider swap
 * is an env change rather than a code change.
 */
import { config as loadDotenv } from 'dotenv';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Find the repository root by walking up to the pnpm workspace marker.
 *
 * `dotenv` defaults to `process.cwd()`, which means a command run from
 * `packages/database` or `apps/worker` silently sees no configuration at all.
 * The Python runtime resolves its root the same way, so both halves read one
 * `.env` no matter where they are started from.
 */
function findRepoRoot(): string {
  let directory = dirname(fileURLToPath(import.meta.url));

  for (let depth = 0; depth < 10; depth += 1) {
    if (existsSync(join(directory, 'pnpm-workspace.yaml'))) return directory;

    const parent = resolve(directory, '..');
    if (parent === directory) break;
    directory = parent;
  }

  return process.cwd();
}

/** The repository root, resolved once. */
export const REPO_ROOT = findRepoRoot();

// A real environment variable always wins; the file only fills the gaps.
loadDotenv({ path: join(REPO_ROOT, '.env') });

/**
 * An env var holding a boolean.
 *
 * `z.coerce.boolean()` is wrong here: it applies JavaScript truthiness, and
 * the string "false" is truthy, so a variable set to `false` would read as
 * `true`. Only the words below count as false.
 */
const envBoolean = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value.trim() === ''
        ? fallback
        : !['false', '0', 'no', 'off'].includes(value.trim().toLowerCase()),
    );

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // Database (Section 8: PostgreSQL / Section 13: Neon or Supabase)
  DATABASE_URL: z.string().url(),

  // API (Section 8: Node.js + Fastify)
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  API_URL: z.string().url().default('http://localhost:4000'),

  // Web (Section 8: Next.js / Section 13: Vercel)
  WEB_URL: z.string().url().default('http://localhost:3000'),

  // Auth (Section 8: Better Auth)
  BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:4000'),

  // Agent runtime (Section 8: Python + FastAPI agent service)
  AGENT_RUNTIME_URL: z.string().url().default('http://localhost:8000'),

  // Shared secret for the runtime's retrieval callbacks (ADR 0010). Without
  // it the internal endpoints refuse every request rather than allowing all.
  INTERNAL_API_TOKEN: z.string().default(''),

  // Queue (Section 8: Redis + BullMQ / Section 13: Upstash free tier)
  REDIS_URL: z.string().url().default('redis://localhost:6379'),

  // Object storage (Section 8). "local" keeps files under TOOLS_DATA_DIR,
  // which needs no credentials and is what the tests run against; "s3" sends
  // them to any S3-compatible bucket — Backblaze B2, Cloudflare R2, MinIO,
  // AWS. Both halves of the stack read these same names, so the Node API and
  // the Python runtime cannot end up pointed at different buckets.
  STORAGE_BACKEND: z.enum(['local', 's3']).default('local'),
  TOOLS_DATA_DIR: z.string().default('./.data/workspaces'),
  S3_BUCKET: z.string().default(''),
  // Backblaze B2: https://s3.<region>.backblazeb2.com
  S3_ENDPOINT: z.string().default(''),
  S3_REGION: z.string().default('us-east-005'),
  S3_ACCESS_KEY_ID: z.string().default(''),
  S3_SECRET_ACCESS_KEY: z.string().default(''),
  // Keys are <S3_PREFIX>/<workspace_id>/<path>.
  S3_PREFIX: z.string().default('workspaces'),
  // B2, R2 and MinIO address buckets by path; virtual-host style would make
  // the bucket a subdomain, which those endpoints do not serve.
  S3_FORCE_PATH_STYLE: envBoolean(true),
}).superRefine((env, ctx) => {
  // Caught at boot rather than at the first download: a bucket-less "s3"
  // backend fails on whichever request happens to touch a file first, which
  // is a confusing way to learn that a variable is missing.
  if (env.STORAGE_BACKEND !== 's3') return;

  for (const key of ['S3_BUCKET', 'S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
    if (!env[key]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `Required when STORAGE_BACKEND is "s3".`,
      });
    }
  }
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

/**
 * Parse and cache the server environment. Throws with a readable summary of
 * every missing/invalid variable rather than failing later at first use.
 */
export function getServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  if (cached) return cached;

  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}\n\nSee .env.example.`);
  }

  cached = parsed.data;
  return cached;
}

/** Test helper: drop the cached env so a new process env can be parsed. */
export function resetServerEnvCache(): void {
  cached = undefined;
}

export const isProduction = (): boolean => getServerEnv().NODE_ENV === 'production';
