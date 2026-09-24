/**
 * Database connection (roadmap Section 8: PostgreSQL).
 *
 * The connection string comes from @agent-os/config so that the Section 13
 * target (Neon / Supabase free tier, or local Docker) is an env-level choice.
 */
import { getServerEnv } from '@agent-os/config';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { schema } from './schema.js';

export * from './schema.js';
export { sql, eq, ne, gt, and, or, desc, asc, count, inArray } from 'drizzle-orm';

export type Database = PostgresJsDatabase<typeof schema>;

let client: postgres.Sql | undefined;
let database: Database | undefined;

export interface CreateDatabaseOptions {
  connectionString?: string;
  maxConnections?: number;
}

/** Create a new, independent connection. Used by tests and the migrator. */
export function createDatabase(options: CreateDatabaseOptions = {}): {
  db: Database;
  client: postgres.Sql;
} {
  const connectionString = options.connectionString ?? getServerEnv().DATABASE_URL;
  const sqlClient = postgres(connectionString, { max: options.maxConnections ?? 10 });
  return { db: drizzle(sqlClient, { schema }), client: sqlClient };
}

/** Process-wide singleton used by the API. */
export function getDatabase(): Database {
  if (!database) {
    const created = createDatabase();
    client = created.client;
    database = created.db;
  }
  return database;
}

export async function closeDatabase(): Promise<void> {
  if (client) {
    await client.end({ timeout: 5 });
    client = undefined;
    database = undefined;
  }
}
