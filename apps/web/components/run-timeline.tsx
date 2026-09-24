'use client';

/**
 * The execution timeline and tool inspector (roadmap Section 12).
 *
 * > Live execution timeline showing planning, tool calls, results, approvals
 * > and completion.
 * > Tool inspector showing input and output for every tool call.
 *
 * Built directly on `run_events`, which is the roadmap's final architectural
 * takeaway: "build the runtime first and the polished UI around its execution
 * events". Nothing here is derived from anywhere else — every row is an event
 * the runtime emitted.
 *
 * A tool call and its result are two separate events, but they are one thing
 * to a person reading the run, so they are paired up: the inspector shows the
 * input and the output together.
 */
import type { RunEvent, RunEventData, RunEventType } from '@agent-os/types';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronRight,
  CircleDot,
  Clock,
  Play,
  ShieldQuestion,
  Users,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';

import { cn } from '@/lib/utils';

/** One row in the timeline. A tool row carries both of its events. */
interface TimelineEntry {
  key: string;
  kind: 'started' | 'planning' | 'tool' | 'delegation' | 'approval' | 'message' | 'terminal';
  title: string;
  detail?: string;
  ok?: boolean;
  at: Date;
  input?: unknown;
  output?: unknown;
  error?: string | null;
  durationMs?: number;
}

function iconFor(entry: TimelineEntry) {
  switch (entry.kind) {
    case 'started':
      return Play;
    case 'planning':
      return CircleDot;
    case 'tool':
      return Wrench;
    case 'delegation':
      return Users;
    case 'approval':
      return ShieldQuestion;
    case 'terminal':
      return entry.ok === false ? AlertTriangle : Check;
    default:
      return ChevronRight;
  }
}

/**
 * Fold the raw event stream into rows.
 *
 * `message_delta` is deliberately dropped: hundreds of one-token events would
 * bury everything else, and `message_completed` carries the whole reply.
 */
export function buildTimeline(events: RunEvent[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  const pendingTools = new Map<string, number>();
  const pendingApprovals = new Map<string, number>();

  for (const event of events) {
    const at = new Date(event.createdAt);

    switch (event.type as RunEventType) {
      case 'run_started': {
        const data = event.data as RunEventData['run_started'] & { memoriesRecalled?: number };
        entries.push({
          key: `${event.seq}`,
          kind: 'started',
          title: 'Run started',
          detail: [
            data.model,
            data.memoriesRecalled
              ? `${data.memoriesRecalled} memor${data.memoriesRecalled === 1 ? 'y' : 'ies'} recalled`
              : null,
          ]
            .filter(Boolean)
            .join(' · '),
          at,
        });
        break;
      }

      case 'planning': {
        const data = event.data as RunEventData['planning'];
        entries.push({
          key: `${event.seq}`,
          kind: 'planning',
          title: data.message,
          detail: `Step ${data.iteration}`,
          at,
        });
        break;
      }

      case 'tool_call': {
        const data = event.data as RunEventData['tool_call'];
        pendingTools.set(data.toolCallId, entries.length);
        entries.push({
          key: `${event.seq}`,
          kind: 'tool',
          title: data.name,
          detail: 'running…',
          input: data.arguments,
          at,
        });
        break;
      }

      case 'tool_result': {
        const data = event.data as RunEventData['tool_result'];
        const index = pendingTools.get(data.toolCallId);

        // Paired onto its call, so the inspector shows input and output
        // together rather than as two disconnected rows.
        if (index !== undefined) {
          entries[index] = {
            ...entries[index]!,
            ok: data.ok,
            detail: data.ok ? `${data.durationMs}ms` : (data.error ?? 'failed'),
            output: data.result,
            error: data.error ?? null,
            durationMs: data.durationMs,
          };
          pendingTools.delete(data.toolCallId);
        }
        break;
      }

      case 'delegation_started': {
        const data = event.data as RunEventData['delegation_started'];
        entries.push({
          key: `${event.seq}`,
          kind: 'delegation',
          title:
            data.tasks.length > 1
              ? `Delegating to ${data.tasks.length} agents in parallel`
              : `Delegating to ${data.tasks[0]?.agent ?? 'an agent'}`,
          input: data.tasks,
          at,
        });
        break;
      }

      case 'delegation_completed': {
        const data = event.data as RunEventData['delegation_completed'];
        const failed = data.results.filter((result) => !result.ok);
        entries.push({
          key: `${event.seq}`,
          kind: 'delegation',
          ok: failed.length === 0,
          title:
            failed.length === 0
              ? 'All agents reported back'
              : `${failed.length} of ${data.results.length} agents failed`,
          output: data.results,
          at,
        });
        break;
      }

      case 'approval_requested': {
        const data = event.data as RunEventData['approval_requested'];
        pendingApprovals.set(data.toolCallId, entries.length);
        entries.push({
          key: `${event.seq}`,
          kind: 'approval',
          title: `Waiting for approval: ${data.name}`,
          detail: 'paused',
          at,
        });
        break;
      }

      case 'approval_resolved': {
        const data = event.data as RunEventData['approval_resolved'];
        const index = pendingApprovals.get(data.toolCallId);

        if (index !== undefined) {
          entries[index] = {
            ...entries[index]!,
            ok: data.approved,
            detail: data.approved ? 'approved' : (data.status ?? 'denied'),
          };
          pendingApprovals.delete(data.toolCallId);
        }
        break;
      }

      case 'message_completed': {
        const data = event.data as RunEventData['message_completed'];
        // A turn that only called tools adds nothing a person needs to read.
        if (!data.content?.trim()) break;

        entries.push({
          key: `${event.seq}`,
          kind: 'message',
          title: 'Assistant replied',
          detail: data.content.slice(0, 120),
          output: data.content,
          at,
        });
        break;
      }

      case 'run_completed': {
        const data = event.data as RunEventData['run_completed'];
        entries.push({
          key: `${event.seq}`,
          kind: 'terminal',
          ok: true,
          title: 'Completed',
          detail: `${data.iterations} step${data.iterations === 1 ? '' : 's'} · ${data.usage.totalTokens.toLocaleString()} tokens · est. $${data.usage.estimatedCostUsd.toFixed(6)}`,
          output: data.output,
          at,
        });
        break;
      }

      case 'run_failed': {
        const data = event.data as RunEventData['run_failed'];
        entries.push({
          key: `${event.seq}`,
          kind: 'terminal',
          ok: false,
          title: 'Failed',
          detail: data.error,
          at,
        });
        break;
      }

      case 'run_cancelled':
        entries.push({
          key: `${event.seq}`,
          kind: 'terminal',
          ok: false,
          title: 'Cancelled',
          at,
        });
        break;

      default:
        break;
    }
  }

  return entries;
}

function Inspector({ entry }: { entry: TimelineEntry }) {
  const hasInput = entry.input !== undefined;
  const hasOutput = entry.output !== undefined && entry.output !== null;

  if (!hasInput && !hasOutput && !entry.error) return null;

  return (
    <div className="mt-2 space-y-2 border-l-2 border-muted pl-3">
      {hasInput ? (
        <div>
          <p className="text-[10px] font-medium uppercase text-muted-foreground">Input</p>
          <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted/60 p-2 text-xs">
            {typeof entry.input === 'string' ? entry.input : JSON.stringify(entry.input, null, 2)}
          </pre>
        </div>
      ) : null}

      {hasOutput ? (
        <div>
          <p className="text-[10px] font-medium uppercase text-muted-foreground">Output</p>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted/60 p-2 text-xs">
            {typeof entry.output === 'string'
              ? entry.output
              : JSON.stringify(entry.output, null, 2)}
          </pre>
        </div>
      ) : null}

      {entry.error ? (
        <div>
          <p className="text-[10px] font-medium uppercase text-destructive">Error</p>
          <pre className="mt-1 max-h-32 overflow-auto rounded bg-destructive/10 p-2 text-xs text-destructive">
            {entry.error}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

export function RunTimeline({
  events,
  live = false,
}: {
  events: RunEvent[];
  live?: boolean;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const entries = buildTimeline(events);

  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {live ? 'Waiting for the run to start…' : 'This run recorded no events.'}
      </p>
    );
  }

  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <ol className="space-y-1">
      {entries.map((entry) => {
        const Icon = iconFor(entry);
        const expandable =
          entry.input !== undefined || entry.output !== undefined || Boolean(entry.error);
        const isOpen = open.has(entry.key);

        return (
          <li key={entry.key} className="rounded-md border px-3 py-2">
            <button
              type="button"
              onClick={() => expandable && toggle(entry.key)}
              className={cn(
                'flex w-full items-start gap-2 text-left',
                expandable ? 'cursor-pointer' : 'cursor-default',
              )}
            >
              <Icon
                className={cn(
                  'mt-0.5 h-4 w-4 shrink-0',
                  entry.ok === false
                    ? 'text-destructive'
                    : entry.kind === 'approval'
                      ? 'text-amber-600 dark:text-amber-400'
                      : entry.kind === 'delegation'
                        ? 'text-blue-600 dark:text-blue-400'
                        : entry.ok === true
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-muted-foreground',
                )}
              />

              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    className={cn(
                      'truncate text-sm',
                      entry.kind === 'tool' && 'font-mono',
                      entry.kind === 'terminal' && 'font-medium',
                    )}
                  >
                    {entry.title}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    {entry.at.toLocaleTimeString()}
                  </span>
                </span>

                {entry.detail ? (
                  <span
                    className={cn(
                      'mt-0.5 block truncate text-xs',
                      entry.ok === false ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {entry.detail}
                  </span>
                ) : null}
              </span>

              {expandable ? (
                <ChevronRight
                  className={cn(
                    'mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                    isOpen && 'rotate-90',
                  )}
                />
              ) : null}
            </button>

            {expandable && isOpen ? <Inspector entry={entry} /> : null}
          </li>
        );
      })}

      {live ? (
        <li className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
          <Ban className="h-3 w-3 animate-pulse" />
          Running…
        </li>
      ) : null}
    </ol>
  );
}
