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
 * Register a cron schedule for a task.
 *
 * The job id is derived from the task id, so re-registering replaces the
 * previous schedule instead of leaving two of them firing.
 */
export async function registerSchedule(
  taskId: string,
  workspaceId: string,
  cronExpression: string,
): Promise<void> {
  await getScheduleQueue().add(
    'schedule',
    { taskId, workspaceId },
    { repeat: { pattern: cronExpression }, jobId: scheduleJobId(taskId) },
  );
}

export async function removeSchedule(taskId: string): Promise<void> {
  const queue = getScheduleQueue();
  const repeatables = await queue.getRepeatableJobs();

  for (const job of repeatables) {
    if (job.id === scheduleJobId(taskId)) {
      await queue.removeRepeatableByKey(job.key);
    }
  }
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
