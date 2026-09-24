/**
 * Persists a run's timeline as it streams.
 *
 * The runtime is stateless (ADR 0005), so this is the only writer of `runs`,
 * `run_events` and the assistant/tool `messages` for a run. Section 10 calls
 * run_events the "detailed execution timeline"; Section 12 renders it.
 *
 * Every insert carries workspace_id — the tenant boundary does not stop at the
 * HTTP layer.
 */
import { eq, getDatabase, memories, messages, runEvents, runs } from '@agent-os/database';
import type { RunEventData, RuntimeStreamEvent, ToolCall } from '@agent-os/types';

import { embedTexts } from './document-ingest.js';

/** Below this an answer is too slight to be worth recalling later. */
const MIN_EPISODIC_OUTPUT_CHARS = 80;

function truncate(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit)}...`;
}

interface RecorderOptions {
  runId: string;
  workspaceId: string;
  conversationId: string | null;
  /** Needed to attribute an episodic memory to the agent that earned it. */
  agentId?: string | null;
  /** The user's message, one half of the episodic memory. */
  input?: string;
}

/**
 * Buffers assistant/tool messages for one run and writes events through.
 *
 * `message_delta` events are stored like any other event — replaying them is
 * what lets the UI reconstruct a completed run's streaming, and Step 9's
 * timeline reads them back.
 */
export class RunRecorder {
  private readonly runId: string;
  private readonly workspaceId: string;
  private readonly conversationId: string | null;
  private readonly agentId: string | null;
  private readonly input: string;

  constructor(options: RecorderOptions) {
    this.runId = options.runId;
    this.workspaceId = options.workspaceId;
    this.conversationId = options.conversationId;
    this.agentId = options.agentId ?? null;
    this.input = options.input ?? '';
  }

  /** Persist one event and apply any run-level side effect it implies. */
  async record(event: RuntimeStreamEvent): Promise<void> {
    const db = getDatabase();

    await db.insert(runEvents).values({
      workspaceId: this.workspaceId,
      runId: this.runId,
      seq: event.seq,
      type: event.type,
      data: event.data as Record<string, unknown>,
    });

    switch (event.type) {
      case 'run_started':
        await db
          .update(runs)
          .set({ status: 'running', startedAt: new Date() })
          .where(eq(runs.id, this.runId));
        break;

      case 'message_completed':
        await this.saveAssistantMessage(event.data as RunEventData['message_completed']);
        break;

      case 'tool_result':
        await this.saveToolMessage(event.data as RunEventData['tool_result']);
        break;

      case 'usage': {
        const usage = event.data as RunEventData['usage'];
        await db
          .update(runs)
          .set({
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            totalTokens: usage.totalTokens,
            // numeric(12,6): the runtime keeps full precision, the column
            // rounds once here.
            estimatedCostUsd: usage.estimatedCostUsd.toFixed(6),
            iterations: usage.iteration,
          })
          .where(eq(runs.id, this.runId));
        break;
      }

      case 'run_completed': {
        const data = event.data as RunEventData['run_completed'];
        await db
          .update(runs)
          .set({
            status: 'completed',
            output: data.output,
            iterations: data.iterations,
            finishedAt: new Date(),
          })
          .where(eq(runs.id, this.runId));

        await this.recordEpisodicMemory(data.output);
        break;
      }

      case 'run_failed': {
        const data = event.data as RunEventData['run_failed'];
        await db
          .update(runs)
          .set({
            status: 'failed',
            error: data.error,
            iterations: data.iterations,
            finishedAt: new Date(),
          })
          .where(eq(runs.id, this.runId));
        break;
      }

      case 'run_cancelled': {
        const data = event.data as RunEventData['run_cancelled'];
        await db
          .update(runs)
          .set({ status: 'cancelled', iterations: data.iterations, finishedAt: new Date() })
          .where(eq(runs.id, this.runId));
        break;
      }

      default:
        break;
    }
  }

  /**
   * Mark a run terminal when the stream died without saying how it ended —
   * a runtime crash, or a dropped connection. Without this a run would sit at
   * 'running' forever.
   */
  async failUnfinished(error: string, seq: number): Promise<void> {
    const db = getDatabase();

    const [run] = await db
      .select({ status: runs.status })
      .from(runs)
      .where(eq(runs.id, this.runId))
      .limit(1);

    // 'queued' matters as much as 'running': a stream that dies before the
    // first event leaves the run exactly there, which is the hardest failure
    // to notice because it looks like it is still waiting its turn.
    if (!run || (run.status !== 'running' && run.status !== 'queued')) return;

    await db.insert(runEvents).values({
      workspaceId: this.workspaceId,
      runId: this.runId,
      seq,
      type: 'run_failed',
      data: { error, iterations: 0 },
    });

    await db
      .update(runs)
      .set({ status: 'failed', error, finishedAt: new Date() })
      .where(eq(runs.id, this.runId));
  }

  /**
   * Write an episodic memory for a completed run (Section 3 Phase 4:
   * "Episodic memory for previous task executions").
   *
   * Recorded as "asked X, answered Y" so a later run retrieving it sees what
   * was actually done, not a disembodied fragment.
   *
   * Never throws. A missing episodic memory is a degraded experience; a run
   * that reports failure after finishing successfully is a wrong answer.
   */
  private async recordEpisodicMemory(output: string): Promise<void> {
    if (!this.agentId || !this.input.trim() || !output.trim()) return;

    // Trivial exchanges are not worth remembering and would crowd out real
    // recollections in retrieval.
    if (output.trim().length < MIN_EPISODIC_OUTPUT_CHARS) return;

    const content =
      `Asked: ${truncate(this.input, 300)}\n` + `Answered: ${truncate(output, 700)}`;

    try {
      const [embedding] = await embedTexts([content]);
      if (!embedding) return;

      await getDatabase().insert(memories).values({
        workspaceId: this.workspaceId,
        agentId: this.agentId,
        kind: 'episodic',
        content,
        embedding,
        sourceRunId: this.runId,
        // Below the 0.5 default: a specific fact the user asked to remember
        // should outrank an automatic transcript summary.
        importance: 0.3,
      });
    } catch {
      // Embedding backend down, or the run was deleted mid-flight.
    }
  }

  private async saveAssistantMessage(data: RunEventData['message_completed']): Promise<void> {
    if (!this.conversationId) return;

    // A turn with neither prose nor tool calls is not worth a row.
    if (!data.content && !data.toolCalls?.length) return;

    await getDatabase()
      .insert(messages)
      .values({
        workspaceId: this.workspaceId,
        conversationId: this.conversationId,
        runId: this.runId,
        role: 'assistant',
        content: data.content,
        toolCalls: (data.toolCalls as ToolCall[] | null) ?? null,
      });
  }

  private async saveToolMessage(data: RunEventData['tool_result']): Promise<void> {
    if (!this.conversationId) return;

    const content = data.ok
      ? JSON.stringify(data.result ?? null)
      : `Error: ${data.error ?? 'tool failed'}`;

    await getDatabase()
      .insert(messages)
      .values({
        workspaceId: this.workspaceId,
        conversationId: this.conversationId,
        runId: this.runId,
        role: 'tool',
        content,
        toolCallId: data.toolCallId,
        toolName: data.name,
      });
  }
}
