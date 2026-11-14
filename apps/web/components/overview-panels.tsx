'use client';

import type { Agent, Run } from '@agent-os/types';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { StatusBadge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/**
 * The two working panels of the overview.
 *
 * Both answer a comparison the old version left to the reader: which recent
 * run cost the most, and how spending moved across the week. Everything is
 * drawn from the runs the page already fetched; nothing here makes a request.
 */

/** "4m ago", "3h ago", "2d ago". Coarse on purpose: this is a glance, not a log. */
export function ago(date: Date | string | number, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - new Date(date).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

/**
 * Recent runs, each with the agent that ran it, when, and a bar showing its
 * cost against the most expensive run in the list.
 *
 * A finished run carries no badge: six identical "Completed" pills told the
 * reader nothing. Only a run that is still moving or went wrong is labelled,
 * so the one that needs attention is the one that stands out.
 */
export function RecentRuns({ runs, agents }: { runs: Run[]; agents: Agent[] }) {
  const names = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);
  const max = Math.max(...runs.map((run) => Number(run.estimatedCostUsd)), 0);

  return (
    <ul className="space-y-1">
      {runs.map((run, index) => {
        const cost = Number(run.estimatedCostUsd);
        const share = max > 0 ? cost / max : 0;
        return (
          <li
            key={run.id}
            className="animate-in-up"
            style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
          >
            <Link
              href={`/runs/${run.id}`}
              className="group block rounded-lg px-3.5 py-3 transition-colors duration-150 hover:bg-accent"
            >
              <div className="flex items-baseline gap-3">
                <p className="min-w-0 flex-1 truncate text-sm font-medium">
                  {run.input || <span className="text-muted-foreground">(no input)</span>}
                </p>
                {run.status === 'completed' ? (
                  <span className="tabular shrink-0 text-sm font-medium">${cost.toFixed(6)}</span>
                ) : (
                  <StatusBadge status={run.status} size="sm" className="shrink-0" />
                )}
              </div>

              <div className="mt-1 flex items-baseline gap-3 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  {names.get(run.agentId) ?? 'Deleted agent'} · {ago(run.createdAt)}
                </span>
                <span className="tabular shrink-0">
                  {run.totalTokens.toLocaleString('en-US')} tokens
                </span>
              </div>

              {/* Cost against the dearest run here. A 2px track, ink on a tone step. */}
              <div className="mt-2 h-0.5 w-full rounded-full bg-muted" aria-hidden>
                <div
                  className="h-full rounded-full bg-foreground/70 transition-[width] duration-500 ease-out group-hover:bg-foreground"
                  style={{ width: `${Math.max(share * 100, cost > 0 ? 2 : 0)}%` }}
                />
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

interface Day {
  key: string;
  label: string;
  long: string;
  cost: number;
  runs: number;
  today: boolean;
}

/**
 * Estimated cost per day for the last seven days.
 *
 * One series, so no legend: the heading names it. Bars in ink, today's in
 * full ink and the rest a step lighter, so the eye lands on now. Every bar
 * answers hover and focus with its day, cost and run count, and a table with
 * the same figures sits behind it for screen readers.
 *
 * Built from the runs the page already has (the latest 100), so on a very
 * busy workspace the oldest days can be undercounted; the note says so.
 */
export function CostByDay({ runs }: { runs: Run[] }) {
  const days = useMemo<Day[]>(() => {
    const out: Day[] = [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    for (let back = 6; back >= 0; back -= 1) {
      const day = new Date(start);
      day.setDate(start.getDate() - back);
      out.push({
        key: day.toDateString(),
        label: day.toLocaleDateString('en-US', { weekday: 'narrow' }),
        long: day.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
        cost: 0,
        runs: 0,
        today: back === 0,
      });
    }
    const byKey = new Map(out.map((day) => [day.key, day]));
    for (const run of runs) {
      const day = byKey.get(new Date(run.createdAt).toDateString());
      if (!day) continue;
      day.cost += Number(run.estimatedCostUsd);
      day.runs += 1;
    }
    return out;
  }, [runs]);

  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...days.map((day) => day.cost), 0);
  const total = days.reduce((sum, day) => sum + day.cost, 0);
  const shown = active === null ? null : days[active]!;
  const capped = runs.length >= 100;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-medium">Cost, last 7 days</p>
        {/* The readout: the hovered day, or the week's total when idle. */}
        <p className="tabular text-sm text-muted-foreground" aria-live="polite">
          {shown ? (
            <>
              <span className="text-foreground">${shown.cost.toFixed(6)}</span> · {shown.runs} run
              {shown.runs === 1 ? '' : 's'} · {shown.long}
            </>
          ) : (
            <>
              <span className="text-foreground">${total.toFixed(6)}</span> total
            </>
          )}
        </p>
      </div>

      <div
        className="mt-4 grid h-28 grid-cols-7 items-end gap-0.5"
        onMouseLeave={() => setActive(null)}
        aria-hidden
      >
        {days.map((day, index) => {
          const height = max > 0 ? (day.cost / max) * 100 : 0;
          return (
            <button
              key={day.key}
              type="button"
              tabIndex={-1}
              className="group flex h-full flex-col justify-end px-1.5"
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
            >
              {/* Data-end rounded, anchored to the baseline; a sliver for zero. */}
              <span
                className={cn(
                  'block w-full rounded-t transition-[height,background-color] duration-500 ease-out',
                  day.today ? 'bg-foreground' : 'bg-foreground/45',
                  active === index && 'bg-foreground',
                )}
                style={{ height: day.cost > 0 ? `max(${height}%, 4px)` : '2px' }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-xs text-muted-foreground" aria-hidden>
        {days.map((day) => (
          <span key={day.key} className={day.today ? 'font-medium text-foreground' : undefined}>
            {day.label}
          </span>
        ))}
      </div>

      <table className="sr-only">
        <caption>Estimated cost per day, last seven days</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Runs</th>
            <th scope="col">Estimated cost</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.key}>
              <th scope="row">{day.long}</th>
              <td>{day.runs}</td>
              <td>${day.cost.toFixed(6)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {capped ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Counted from the latest 100 runs, so earlier days may read low.
        </p>
      ) : null}
    </div>
  );
}
