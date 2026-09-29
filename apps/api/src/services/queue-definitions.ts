/**
 * Queue definitions (roadmap Section 8: Redis + BullMQ; Section 2's
 * "Task / Job Queue -> Agent Worker").
 *
 * Shared by the API, which enqueues, and `apps/worker`, which consumes.
 * Keeping the names and payload shapes in one module is what stops the two
 * drifting — and they live here, on the control-plane side, so the dependency
 * runs worker -> api and never cycles.
 */
import { getServerEnv } from '@agent-os/config';
import { Queue, type ConnectionOptions } from 'bullmq';

export const RUN_QUEUE = 'agent-runs';
export const SCHEDULE_QUEUE = 'agent-schedules';

/** One job: execute a run that already exists in the database. */
export interface RunJobData {
  runId: string;
  workspaceId: string;
}

/** One job: a scheduled task has fired and needs a run created. */
export interface ScheduleJobData {
  taskId: string;
  workspaceId: string;
}

export function redisConnection(): ConnectionOptions {
  const { REDIS_URL } = getServerEnv();
  const url = new URL(REDIS_URL);

  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    // `redis://host:6379/2` selects database 2. It used to be dropped, so
    // two deployments sharing one Redis by number shared its queues too.
    db: Number(url.pathname.slice(1)) || 0,
    // Upstash and most hosted Redis require TLS (rediss://).
    tls: url.protocol === 'rediss:' ? {} : undefined,
    // BullMQ requires this; a retry limit would make a blocking command fail
    // mid-job rather than wait for Redis to come back.
    maxRetriesPerRequest: null,
  };
}

let runQueue: Queue<RunJobData> | undefined;
let scheduleQueue: Queue<ScheduleJobData> | undefined;

export function getRunQueue(): Queue<RunJobData> {
  if (!runQueue) {
    runQueue = new Queue<RunJobData>(RUN_QUEUE, {
      connection: redisConnection(),
      defaultJobOptions: {
        // A run is not idempotent — it calls models and tools that cost money
        // and may act on the world. One attempt; a failure is recorded on the
        // run and surfaced, not silently repeated.
        attempts: 1,
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 86400 },
      },
    });
  }
  return runQueue;
}

export function getScheduleQueue(): Queue<ScheduleJobData> {
  if (!scheduleQueue) {
    scheduleQueue = new Queue<ScheduleJobData>(SCHEDULE_QUEUE, {
      connection: redisConnection(),
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { age: 3600, count: 200 },
        removeOnFail: { age: 86400 },
      },
    });
  }
  return scheduleQueue;
}

/** Stable id for a task's repeatable job, so re-registering replaces it. */
export function scheduleJobId(taskId: string): string {
  return `task:${taskId}`;
}

export async function closeQueues(): Promise<void> {
  await Promise.all([runQueue?.close(), scheduleQueue?.close()]);
  runQueue = undefined;
  scheduleQueue = undefined;
}
