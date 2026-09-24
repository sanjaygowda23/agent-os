'use client';

/**
 * Starting a run and watching it (roadmap Section 3 Phase 7: real-time run
 * timeline; Section 12: live execution timeline).
 *
 * Two steps since Step 8, because runs execute in the worker rather than in
 * the request: `POST /api/runs` enqueues and returns a run id, then
 * `GET /api/runs/:id/stream` tails the run's events.
 *
 * That split is what lets a run pause for a human approval and outlive the
 * page that started it — and it means a client can join late or reconnect and
 * still see the whole timeline, because the events are already durable.
 */
import { WORKSPACE_HEADER, type RunEventType, type RuntimeStreamEvent } from '@agent-os/types';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface StartRunOptions {
  workspaceId: string;
  agentId: string;
  conversationId?: string;
  message: string;
  signal?: AbortSignal;
  onAccepted?: (info: { runId: string; conversationId: string }) => void;
  onEvent: (event: RuntimeStreamEvent) => void;
}

interface SseFrame {
  id: string | null;
  event: string;
  data: string;
}

function parseFrame(raw: string): SseFrame | null {
  let event = 'message';
  let id: string | null = null;
  const dataLines: string[] = [];

  for (const line of raw.split('\n')) {
    if (line.startsWith(':')) continue; // keep-alive comment
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('id:')) id = line.slice(3).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }

  if (dataLines.length === 0) return null;
  return { id, event, data: dataLines.join('') };
}

async function readError(response: Response, fallback: string): Promise<string> {
  const text = await response.text().catch(() => '');
  try {
    return JSON.parse(text).error?.message ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Start a run, then drive `onEvent` until it reaches a terminal state.
 *
 * Reconnects automatically with Last-Event-ID: a long run can outlast a
 * single connection, and losing the tail should not look like a failed run.
 */
export async function startRunStream(options: StartRunOptions): Promise<void> {
  const headers = {
    'content-type': 'application/json',
    [WORKSPACE_HEADER]: options.workspaceId,
  };

  const started = await fetch(`${API_URL}/api/runs`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      agentId: options.agentId,
      conversationId: options.conversationId,
      message: options.message,
    }),
    signal: options.signal,
  });

  if (!started.ok) {
    throw new Error(await readError(started, `Run failed to start (${started.status}).`));
  }

  const accepted = (await started.json()) as { runId: string; conversationId: string };
  options.onAccepted?.(accepted);

  await tailRun(accepted.runId, options);
}

const TERMINAL: RunEventType[] = ['run_completed', 'run_failed', 'run_cancelled'];

/** Collapse CRLF to LF, so frame boundaries are found either way. */
function normalise(chunk: string): string {
  return chunk.split('\r\n').join('\n');
}

async function tailRun(runId: string, options: StartRunOptions): Promise<void> {
  let lastSeq = -1;
  let done = false;

  while (!done && !options.signal?.aborted) {
    const response = await fetch(`${API_URL}/api/runs/${runId}/stream`, {
      credentials: 'include',
      headers: {
        accept: 'text/event-stream',
        [WORKSPACE_HEADER]: options.workspaceId,
        ...(lastSeq >= 0 ? { 'last-event-id': String(lastSeq) } : {}),
      },
      signal: options.signal,
    });

    if (!response.ok || !response.body) {
      throw new Error(await readError(response, `Could not watch the run (${response.status}).`));
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) break;

        // An SSE producer may delimit frames with CRLF. A parser that
        // only looks for a bare blank line would buffer forever without
        // ever yielding an event - silently, which is the worst way for
        // it to fail.
        buffer += normalise(decoder.decode(value, { stream: true }));

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const frame = parseFrame(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf('\n\n');

          if (!frame) continue;

          try {
            const payload = JSON.parse(frame.data) as RuntimeStreamEvent<RunEventType>;
            if (typeof payload.seq === 'number') lastSeq = payload.seq;

            options.onEvent(payload);

            if (TERMINAL.includes(payload.type)) done = true;
          } catch {
            // A malformed frame is not worth abandoning the run over.
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }

    // The server caps a single stream; reconnect unless the run has ended.
    if (!done && !options.signal?.aborted) {
      await new Promise((resume) => setTimeout(resume, 250));
    }
  }
}
