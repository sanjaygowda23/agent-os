/**
 * Plain-SQL migration runner.
 *
 * Applies every file in infrastructure/migrations in filename order and records
 * what has run in the `_migrations` table. Keeping migrations as raw .sql is
 * what lets infrastructure/migrations (roadmap Section 9) stay the source of
 * truth — see docs/decisions/0001-orm-choice.md.
 *
 *   pnpm db:migrate
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getServerEnv } from '@agent-os/config';
import postgres from 'postgres';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(here, '../../../infrastructure/migrations');

export async function runMigrations(
  connectionString: string,
  migrationsDir: string = MIGRATIONS_DIR,
): Promise<string[]> {
  const sql = postgres(connectionString, { max: 1 });
  const applied: string[] = [];

  try {
    await sql`
      CREATE TABLE IF NOT EXISTS _migrations (
        name        text PRIMARY KEY,
        checksum    text        NOT NULL,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )
    `;

    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

    const rows = await sql<{ name: string; checksum: string }[]>`
      SELECT name, checksum FROM _migrations
    `;
    const previous = new Map(rows.map((row) => [row.name, row.checksum]));

    for (const file of files) {
      const contents = await readFile(join(migrationsDir, file), 'utf8');
      const checksum = createHash('sha256').update(contents).digest('hex');
      const existing = previous.get(file);

      if (existing) {
        if (existing !== checksum) {
          throw new Error(
            `Migration ${file} has changed after being applied. ` +
              'Add a new migration file instead of editing an applied one.',
          );
        }
        continue;
      }

      await sql.unsafe(contents);
      await sql`
        INSERT INTO _migrations (name, checksum) VALUES (${file}, ${checksum})
      `;
      applied.push(file);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }

  return applied;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  const { DATABASE_URL } = getServerEnv();
  runMigrations(DATABASE_URL)
    .then((applied) => {
      if (applied.length === 0) {
        console.log('No pending migrations.');
      } else {
        for (const name of applied) console.log(`Applied ${name}`);
      }
      process.exit(0);
    })
    .catch((error: unknown) => {
      console.error('Migration failed:', error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
