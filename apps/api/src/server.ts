/**
 * API entrypoint. Runs pending migrations, then serves.
 */
import { getServerEnv } from '@agent-os/config';
import { closeDatabase } from '@agent-os/database';
import { runMigrations } from '@agent-os/database/migrate';

import { buildApp } from './app.js';

async function main(): Promise<void> {
  const env = getServerEnv();

  const applied = await runMigrations(env.DATABASE_URL);
  if (applied.length > 0) {
    console.log(`Applied ${applied.length} migration(s): ${applied.join(', ')}`);
  }

  const app = await buildApp();
  await app.listen({ port: env.API_PORT, host: env.API_HOST });

  // After listening, and never fatal: Redis being down must not stop the API
  // serving everything that does not need it. The next start reconciles.
  const { reconcileSchedules } = await import('./services/queue.js');
  reconcileSchedules()
    .then((result) => app.log.info(result, 'task schedules reconciled'))
    .catch((error: unknown) => app.log.warn({ err: error }, 'could not reconcile task schedules'));

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error('Failed to start API:', error);
  process.exit(1);
});
