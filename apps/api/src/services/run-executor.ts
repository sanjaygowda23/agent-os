/**
 * Drive one run to completion and record it.
 *
 * Shared by `apps/worker` (background and scheduled runs) and available to the
 * API. `RunRecorder` is the same one the interactive path uses, so a
 * backgrounded run produces an identical `run_events` timeline — which is what
 * lets Section 12's live view work the same for both.
 */
import { eq, getDatabase, runs } from '@agent-os/database';
import type { RunStatus } from '@agent-os/types';

import { streamRun } from './agent-runtime-client.js';
import { RunRecorder } from './run-recorder.js';
import { buildRunRequest, ToolCatalogUnavailableError } from './run-request.js';

export interface RunOutcome {
  status: RunStatus;
  iterations: number;
}

/**
 * Execute an already-created run.
 *
 * Never throws for an ordinary failure: the run row is marked `failed` with
 * the reason, because a run that vanishes without explanation is worse than
 * one that reports what went wrong.
 */
export async function executeRun(runId: string, workspaceId: string): Promise<RunOutcome> {
  const db = getDatabase();

  // A workflow run is deterministic orchestration, not the Section 5 loop, so
  // it goes to its own executor - which emits the same events, so everything
  // downstream is unaffected.
  const [kind] = await db
    .select({ workflowId: runs.workflowId })
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);

  if (kind?.workflowId) {
    const { executeWorkflow } = await import('./workflow-executor.js');
    await executeWorkflow(runId, workspaceId);

    const [finished] = await db
      .select({ status: runs.status, iterations: runs.iterations })
      .from(runs)
      .where(eq(runs.id, runId))
      .limit(1);

    return {
      status: (finished?.status ?? 'failed') as RunStatus,
      iterations: finished?.iterations ?? 0,
    };
  }

  let built: Awaited<ReturnType<typeof buildRunRequest>>;

  try {
    built = await buildRunRequest(runId, workspaceId);
  } catch (error) {
    if (!(error instanceof ToolCatalogUnavailableError)) throw error;

    await db
      .update(runs)
      .set({ status: 'failed', error: error.message, finishedAt: new Date() })
      .where(eq(runs.id, runId));

    return { status: 'failed', iterations: 0 };
  }

  if (!built) {
    // The run or its agent was deleted between enqueue and pickup. Saying so
    // beats leaving the row at 'queued', which reads as "still waiting".
    await db
      .update(runs)
      .set({
        status: 'failed',
        error: 'The run could not be prepared; its agent may have been deleted.',
        finishedAt: new Date(),
      })
      .where(eq(runs.id, runId));

    return { status: 'failed', iterations: 0 };
  }

  const recorder = new RunRecorder({
    runId,
    workspaceId,
    conversationId: built.conversationId,
    agentId: built.agentId,
    input: built.request.message,
  });

  let lastSeq = 0;
  let iterations = 0;

  try {
    for await (const event of streamRun(built.request)) {
      lastSeq = event.seq;
      await recorder.record(event);

      const data = event.data as { iterations?: number };
      if (typeof data.iterations === 'number') iterations = data.iterations;
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'The agent runtime stream failed.';
    await recorder.failUnfinished(detail, lastSeq + 1);
    return { status: 'failed', iterations };
  }

  const [row] = await db
    .select({ status: runs.status })
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);

  return { status: (row?.status ?? 'failed') as RunStatus, iterations };
}
