/**
 * Background agent worker (roadmap Section 2: "Task / Job Queue -> Agent
 * Worker"; Section 3 Phase 7: Redis + BullMQ background jobs and
 * scheduled/cron tasks).
 *
 * This is the execution plane. The API enqueues a run and returns immediately;
 * this process executes it against the agent runtime and records every event,
 * exactly as the inline path does — `RunRecorder` is shared, so a backgrounded
 * run produces the same timeline as an interactive one.
 *
 * Transport to the runtime is HTTP/SSE, as ADR 0003 planned for this step.
 */
import { executeRun } from '@agent-os/api/services/run-executor';
import { getServerEnv } from '@agent-os/config';
import {
  agents,
  closeDatabase,
  conversations,
  eq,
  getDatabase,
  messages,
  runs,
  tasks,
} from '@agent-os/database';
import { Worker, type Job } from 'bullmq';

import {
  RUN_QUEUE,
  SCHEDULE_QUEUE,
  closeQueues,
  getRunQueue,
  redisConnection,
  type RunJobData,
  type ScheduleJobData,
} from '@agent-os/api/services/queue-definitions';

const log = (message: string, context: Record<string, unknown> = {}): void => {
  // Structured, so execution logs are greppable (Section 3 Phase 7:
  // "Execution logs and observability").
  console.log(JSON.stringify({ at: new Date().toISOString(), message, ...context }));
};

/** A run in one of these is finished; nothing should execute it again. */
const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'cancelled'] as const;

async function handleRun(job: Job<RunJobData>): Promise<void> {
  const { runId, workspaceId } = job.data;

  /**
   * Skip a job whose run has already finished.
   *
   * `attempts: 1` says a run must never be executed twice — it calls models
   * and tools that cost money and may act on the world. That covers retries,
   * but not redelivery: if this process dies after the run completes and
   * before BullMQ acks the job, the job is stalled, not failed, and the next
   * worker to start picks it up again. Observed in practice after a restart.
   *
   * The run row is the authority on whether the work happened, so consult it
   * rather than trusting the queue.
   */
  const [existing] = await getDatabase()
    .select({ status: runs.status })
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);

  if (!existing) {
    log('run.skipped', { runId, workspaceId, jobId: job.id, reason: 'run no longer exists' });
    return;
  }

  if ((TERMINAL_RUN_STATUSES as readonly string[]).includes(existing.status)) {
    log('run.skipped', {
      runId,
      workspaceId,
      jobId: job.id,
      reason: 'already finished',
      status: existing.status,
    });
    return;
  }

  log('run.started', { runId, workspaceId, jobId: job.id });

  const started = Date.now();

  try {
    const outcome = await executeRun(runId, workspaceId);
    log('run.finished', {
      runId,
      status: outcome.status,
      iterations: outcome.iterations,
      ms: Date.now() - started,
    });
  } catch (error) {
    // executeRun already marks the run failed; this is the log line.
    log('run.errored', {
      runId,
      ms: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * A scheduled task fired: create a run row and enqueue it.
 *
 * Kept separate from execution so a schedule that fires while the previous
 * run is still going queues behind it rather than blocking the scheduler.
 */
async function handleSchedule(job: Job<ScheduleJobData>): Promise<void> {
  const { taskId } = job.data;
  const db = getDatabase();

  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);

  if (!task || !task.enabled) {
    log('schedule.skipped', { taskId, reason: task ? 'disabled' : 'missing' });
    return;
  }

  const [agent] = await db.select().from(agents).where(eq(agents.id, task.agentId)).limit(1);

  if (!agent) {
    log('schedule.skipped', { taskId, reason: 'agent-missing' });
    return;
  }

  const [conversation] = await db
    .insert(conversations)
    .values({
      workspaceId: task.workspaceId,
      agentId: agent.id,
      title: `${task.name} — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      createdBy: task.createdBy,
    })
    .returning({ id: conversations.id });

  await db.insert(messages).values({
    workspaceId: task.workspaceId,
    conversationId: conversation!.id,
    role: 'user',
    content: task.input,
  });

  const [run] = await db
    .insert(runs)
    .values({
      workspaceId: task.workspaceId,
      agentId: agent.id,
      conversationId: conversation!.id,
      status: 'queued',
      model: agent.model,
      input: task.input,
      createdBy: task.createdBy,
    })
    .returning({ id: runs.id });

  await db
    .update(tasks)
    .set({
      lastRunId: run!.id,
      lastRunAt: new Date(),
      lastStatus: 'queued',
      runCount: task.runCount + 1,
      updatedAt: new Date(),
    })
    .where(eq(tasks.id, task.id));

  await getRunQueue().add('run', { runId: run!.id, workspaceId: task.workspaceId });

  log('schedule.enqueued', { taskId, runId: run!.id });
}

async function main(): Promise<void> {
  const env = getServerEnv();
  log('worker.starting', { runtime: env.AGENT_RUNTIME_URL });

  const connection = redisConnection();

  const runWorker = new Worker<RunJobData>(RUN_QUEUE, handleRun, {
    connection,
    // Each run holds an SSE connection to the runtime for its whole duration,
    // so this is the number of runs this process executes at once.
    concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4),
  });

  const scheduleWorker = new Worker<ScheduleJobData>(SCHEDULE_QUEUE, handleSchedule, {
    connection,
    concurrency: 2,
  });

  for (const [name, worker] of [
    ['runs', runWorker],
    ['schedules', scheduleWorker],
  ] as const) {
    worker.on('failed', (job, error) => {
      log('job.failed', { queue: name, jobId: job?.id, error: error.message });
    });
    worker.on('error', (error) => {
      log('worker.error', { queue: name, error: error.message });
    });
  }

  log('worker.ready', {});

  const shutdown = async (signal: string): Promise<void> => {
    log('worker.stopping', { signal });
    // Let in-flight runs finish rather than orphaning them mid-stream.
    await Promise.all([runWorker.close(), scheduleWorker.close()]);
    await closeQueues();
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error('Worker failed to start:', error);
  process.exit(1);
});
