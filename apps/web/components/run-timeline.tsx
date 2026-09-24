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
  Check,
  ChevronRight,
  CircleDot,
  Clock,
  Play,
  ShieldQuestion,
  Users,
  Wrench,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';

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

/**
 * The tool inspector (Section 12): the exact input the model sent and the
 * exact result it got back. Input and output sit side by side on a wide
 * screen because the question is almost always "given that, why this?".
 */
function Inspector({ entry }: { entry: TimelineEntry }) {
  const hasInput = entry.input !== undefined;
  const hasOutput = entry.output !== undefined && entry.output !== null;

  if (!hasInput && !hasOutput && !entry.error) return null;

  return (
    <div className="mt-3 animate-slide-down space-y-3">
      <div className={cn('grid gap-3', hasInput && hasOutput && 'lg:grid-cols-2')}>
        {hasInput ? <Payload label="Input" value={entry.input} /> : null}
        {hasOutput ? <Payload label="Output" value={entry.output} /> : null}
      </div>

      {entry.error ? (
        <div>
          <PayloadLabel tone="danger">Error</PayloadLabel>
          <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-destructive/25 bg-destructive-subtle p-3 font-mono text-xs leading-relaxed text-destructive">
            {entry.error}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

function PayloadLabel({
  children,
  tone = 'muted',
}: {
  children: ReactNode;
  tone?: 'muted' | 'danger';
}) {
  return (
    <p
      className={cn(
        'text-[10px] font-semibold uppercase tracking-[0.1em]',
        tone === 'danger' ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {children}
    </p>
  );
}

function Payload({ label, value }: { label: string; value: unknown }) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);

  return (
    <div className="min-w-0">
      <PayloadLabel>{label}</PayloadLabel>
      <pre className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed text-foreground/85">
        {text}
      </pre>
    </div>
  );
}

/** Icon tint by outcome, so a glance down the rail reads as a status column. */
function toneFor(entry: TimelineEntry) {
  if (entry.ok === false) return 'border-destructive/25 bg-destructive-subtle text-destructive';
  if (entry.kind === 'approval') return 'border-warning/25 bg-warning-subtle text-warning';
  if (entry.kind === 'delegation') return 'border-info/25 bg-info-subtle text-info';
  if (entry.ok === true) return 'border-success/25 bg-success-subtle text-success';
  if (entry.kind === 'tool') return 'border-primary/20 bg-primary-subtle text-primary';
  return 'border-border bg-muted text-muted-foreground';
}

export function RunTimeline({ events, live = false }: { events: RunEvent[]; live?: boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const entries = buildTimeline(events);

  if (entries.length === 0) {
    return (
      <div className="flex items-center gap-2.5 py-6 text-sm text-muted-foreground">
        {live ? (
          <>
            <span className="pulse-dot size-1.5 rounded-full bg-info text-info" aria-hidden />
            Waiting for the run to start…
          </>
        ) : (
          'This run recorded no events.'
        )}
      </div>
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
    <ol className="relative">
      {/* The rail. Runs behind the icons and stops short at both ends, so a
          finished run does not trail off into nothing. */}
      <span className="absolute bottom-6 left-[15px] top-6 w-px bg-border" aria-hidden />

      {entries.map((entry, index) => {
        const Icon = iconFor(entry);
        const expandable =
          entry.input !== undefined || entry.output !== undefined || Boolean(entry.error);
        const isOpen = open.has(entry.key);
        const isLast = index === entries.length - 1;

        return (
          <li
            key={entry.key}
            className="relative animate-in-up pb-1"
            style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}
          >
            <div className="flex gap-3">
              <span
                className={cn(
                  'relative z-10 mt-1 grid size-8 shrink-0 place-items-center rounded-full border bg-card',
                  toneFor(entry),
                )}
              >
                <Icon className="size-[15px]" aria-hidden />
                {live && isLast && entry.kind !== 'terminal' ? (
                  <span className="pulse-dot absolute inset-0 rounded-full" aria-hidden />
                ) : null}
              </span>

              <div
                className={cn(
                  'min-w-0 flex-1 rounded-lg px-3 py-2 transition-colors',
                  expandable && 'cursor-pointer hover:bg-accent/60',
                  isOpen && 'bg-accent/50',
                )}
                onClick={() => expandable && toggle(entry.key)}
                role={expandable ? 'button' : undefined}
                tabIndex={expandable ? 0 : undefined}
                aria-expanded={expandable ? isOpen : undefined}
                onKeyDown={(event) => {
                  if (!expandable) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggle(entry.key);
                  }
                }}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span
                    className={cn(
                      'min-w-0 truncate text-sm',
                      entry.kind === 'tool' && 'font-mono font-medium',
                      entry.kind === 'terminal' && 'font-semibold',
                    )}
                  >
                    {entry.title}
                  </span>

                  <span className="flex shrink-0 items-center gap-2">
                    {entry.durationMs !== undefined ? (
                      <span className="tabular rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {entry.durationMs}ms
                      </span>
                    ) : null}
                    <span className="tabular flex items-center gap-1 text-[10px] text-muted-foreground/70">
                      <Clock className="size-3" aria-hidden />
                      {entry.at.toLocaleTimeString()}
                    </span>
                    {expandable ? (
                      <ChevronRight
                        className={cn(
                          'size-3.5 text-muted-foreground transition-transform duration-200 ease-out',
                          isOpen && 'rotate-90',
                        )}
                        aria-hidden
                      />
                    ) : null}
                  </span>
                </div>

                {entry.detail ? (
                  <p
                    className={cn(
                      'mt-0.5 truncate text-xs',
                      entry.ok === false ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {entry.detail}
                  </p>
                ) : null}

                {isOpen ? <Inspector entry={entry} /> : null}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
