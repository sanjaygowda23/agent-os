/**
 * Enqueueing (roadmap Section 8: Redis + BullMQ).
 *
 * The control plane's side of Section 2's "Task / Job Queue -> Agent Worker":
 * it creates the records and puts a job on the queue. `apps/worker` consumes.
 * The queue definitions live in the worker package so both halves share one
 * set of names and payload shapes.
 */
import {
  agents,
  and,
  conversations,
  eq,
  getDatabase,
  messages,
  runs,
  tasks,
} from '@agent-os/database';
import { getRunQueue, getScheduleQueue, scheduleJobId } from './queue-definitions.js';

export async function enqueueRun(runId: string, workspaceId: string): Promise<void> {
  await getRunQueue().add('run', { runId, workspaceId });
}

/**
 * Register a cron schedule for a task, replacing any it already has.
 *
 * One BullMQ job scheduler per task, named by the task id. Upserting by that
 * name is what makes a changed cron *replace* the old one.
 *
 * This used to be `queue.add(..., { repeat, jobId })`. A legacy repeatable is
 * keyed by a hash that includes the pattern, so a new cron made a second
 * schedule beside the first and the task fired on both; and BullMQ lists
 * legacy repeatables without the job id, so `removeSchedule` could never find
 * one to remove - deleted and disabled tasks kept firing (the worker skipped
 * them, but only because it rechecks the row). `reconcileSchedules` clears
 * the ones already out there.
 */
export async function registerSchedule(
  taskId: string,
  workspaceId: string,
  cronExpression: string,
): Promise<void> {
  await getScheduleQueue().upsertJobScheduler(
    scheduleJobId(taskId),
    { pattern: cronExpression },
    { name: 'schedule', data: { taskId, workspaceId } },
  );
}

export async function removeSchedule(taskId: string): Promise<void> {
  const queue = getScheduleQueue();
  await queue.removeJobScheduler(scheduleJobId(taskId));

  // A schedule made before the change is a legacy repeatable: its key is a
  // hash, and the only thing linking it to the task is the data on its next
  // pending job.
  for (const job of await queue.getDelayed()) {
    if (job.data?.taskId === taskId && job.repeatJobKey) {
      await queue.removeRepeatableByKey(job.repeatJobKey);
    }
  }
}

/**
 * Make Redis agree with the tasks table: exactly one scheduler per enabled
 * scheduled task, with its current cron, and nothing else.
 *
 * Run at startup. Schedules live in Redis and tasks in Postgres, so they can
 * drift - a Redis flush loses every schedule, a crash between the two writes
 * leaves one without the other, and the legacy repeatables above were never
 * removed at all. Idempotent: running it twice changes nothing the second
 * time.
 */
const LEGACY_REPEAT_KEY = /^[0-9a-f]{32}$/;

export async function reconcileSchedules(): Promise<{ registered: number; removed: number }> {
  const queue = getScheduleQueue();
  const wanted = await getDatabase()
    .select({
      id: tasks.id,
      workspaceId: tasks.workspaceId,
      cronExpression: tasks.cronExpression,
    })
    .from(tasks)
    .where(and(eq(tasks.kind, 'scheduled'), eq(tasks.enabled, true)));

  const wantedIds = new Set(wanted.map((task) => scheduleJobId(task.id)));
  let removed = 0;

  for (const scheduler of await queue.getJobSchedulers()) {
    // Identified by `key`, not `id`: BullMQ lists a named scheduler with its
    // name as the key and no id at all. A legacy repeatable's key is instead
    // a 32-character hash.
    if (wantedIds.has(scheduler.key)) continue;

    if (LEGACY_REPEAT_KEY.test(scheduler.key)) await queue.removeRepeatableByKey(scheduler.key);
    else await queue.removeJobScheduler(scheduler.key);
    removed += 1;
  }

  for (const task of wanted) {
    if (task.cronExpression) {
      await registerSchedule(task.id, task.workspaceId, task.cronExpression);
    }
  }

  return { registered: wanted.length, removed };
}

/**
 * Create the conversation, message and run for a task, then enqueue it.
 *
 * The same shape the worker uses when a schedule fires, so "run now" and a
 * scheduled firing produce identical records.
 */
export async function startRunForTask(
  task: typeof tasks.$inferSelect,
  userId: string,
): Promise<string> {
  const db = getDatabase();

  const [agent] = await db
    .select({ model: agents.model })
    .from(agents)
    .where(eq(agents.id, task.agentId))
    .limit(1);

  if (!agent) {
    throw new Error('The task refers to an agent that no longer exists.');
  }

  const [conversation] = await db
    .insert(conversations)
    .values({
      workspaceId: task.workspaceId,
      agentId: task.agentId,
      title: task.name,
      createdBy: userId,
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
      agentId: task.agentId,
      conversationId: conversation!.id,
      status: 'queued',
      model: agent.model,
      input: task.input,
      createdBy: userId,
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

  await enqueueRun(run!.id, task.workspaceId);

  return run!.id;
}
