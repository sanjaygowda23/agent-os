'use client';

import type { Agent, Run } from '@agent-os/types';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';

import { ago } from '@/components/overview-panels';
import { Badge } from '@/components/ui/badge';
import { Stat } from '@/components/ui/page-header';
import { cn } from '@/lib/utils';

/**
 * The agents list, as a ledger rather than a row of identical cards.
 *
 * Each agent is shown with what it has actually done: how often it ran, when
 * it last did, what it cost, and which of the last seven days it was busy.
 * All of it is folded from the workspace's runs in one request; no per-agent
 * calls. Agents in use sort to the top, so the list opens on the ones that
 * matter today and the forgotten experiments sink.
 *
 * The runs endpoint returns the latest 100, so the figures describe recent
 * use. The column heading says "recent" for that reason.
 */

interface Usage {
  runs: number;
  cost: number;
  last: number | null;
  live: boolean;
  /** Runs per day, oldest first, for the last seven days. */
  week: number[];
}

const LIVE = new Set(['running', 'queued', 'awaiting_approval']);
const DAY = 24 * 60 * 60 * 1000;

function usageByAgent(runs: Run[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const firstDay = today.getTime() - 6 * DAY;

  const usage = new Map<string, Usage>();
  for (const run of runs) {
    const entry =
      usage.get(run.agentId) ??
      ({ runs: 0, cost: 0, last: null, live: false, week: [0, 0, 0, 0, 0, 0, 0] } as Usage);
    const at = new Date(run.createdAt).getTime();
    entry.runs += 1;
    entry.cost += Number(run.estimatedCostUsd);
    entry.last = Math.max(entry.last ?? 0, at);
    entry.live ||= LIVE.has(run.status);
    if (at >= firstDay) {
      const index = Math.min(6, Math.floor((at - firstDay) / DAY));
      entry.week[index]! += 1;
    }
    usage.set(run.agentId, entry);
  }
  return usage;
}

export function AgentLedger({ agents, runs }: { agents: Agent[]; runs: Run[] }) {
  const usage = useMemo(() => usageByAgent(runs), [runs]);

  const sorted = useMemo(
    () =>
      [...agents].sort((a, b) => {
        const ua = usage.get(a.id)?.last ?? 0;
        const ub = usage.get(b.id)?.last ?? 0;
        if (ua !== ub) return ub - ua;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }),
    [agents, usage],
  );

  const summary = useMemo(() => {
    const week = Date.now() - 7 * DAY;
    let usedThisWeek = 0;
    let busiest: { name: string; runs: number } | null = null;
    let spend = 0;
    for (const agent of agents) {
      const entry = usage.get(agent.id);
      if (!entry) continue;
      spend += entry.cost;
      if ((entry.last ?? 0) >= week) usedThisWeek += 1;
      if (!busiest || entry.runs > busiest.runs) busiest = { name: agent.name, runs: entry.runs };
    }
    return { usedThisWeek, busiest, spend };
  }, [agents, usage]);

  const maxDay = Math.max(1, ...[...usage.values()].flatMap((entry) => entry.week));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Agents" value={agents.length} />
        <Stat
          label="Used this week"
          value={summary.usedThisWeek}
          hint={`of ${agents.length}`}
        />
        <Stat
          label="Busiest"
          value={summary.busiest ? summary.busiest.runs : 0}
          hint={summary.busiest ? summary.busiest.name : 'no runs yet'}
        />
        <Stat label="Recent spend" value={`$${summary.spend.toFixed(6)}`} hint="estimated" />
      </div>

      <div className="overflow-hidden rounded-lg bg-card">
        {/* Column headings, wide screens only; on a phone each row labels itself. */}
        <div className="hidden grid-cols-[minmax(0,1fr)_7rem_6rem_6.5rem_7.5rem_1rem] gap-x-5 px-5 pb-2 pt-4 text-xs text-muted-foreground md:grid">
          <span>Agent</span>
          <span>Last 7 days</span>
          <span className="text-right">Recent runs</span>
          <span className="text-right">Last run</span>
          <span className="text-right">Recent spend</span>
          <span />
        </div>

        <ul>
          {sorted.map((agent, index) => {
            const entry = usage.get(agent.id);
            return (
              <li
                key={agent.id}
                className="animate-in-up border-t border-border/60 first:border-t-0"
                style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
              >
                <Link
                  href={`/agents/${agent.id}`}
                  className="group grid grid-cols-[minmax(0,1fr)_1rem] items-center gap-x-5 gap-y-3 px-5 py-4 transition-colors duration-150 hover:bg-accent md:grid-cols-[minmax(0,1fr)_7rem_6rem_6.5rem_7.5rem_1rem]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {entry?.live ? (
                        <span
                          className="pulse-dot size-1.5 shrink-0 rounded-full bg-info text-info"
                          aria-label="Running now"
                        />
                      ) : null}
                      <p className="truncate text-[15px] font-medium">{agent.name}</p>
                      {agent.role !== 'custom' ? (
                        <Badge tone="outline" size="sm" className="capitalize">
                          {agent.role}
                        </Badge>
                      ) : null}
                      {agent.canDelegate ? (
                        <Badge tone="outline" size="sm">
                          Delegates
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 truncate text-sm text-muted-foreground">
                      <span className="font-mono text-xs">{agent.model}</span>
                      {agent.description ? <> · {agent.description}</> : null}
                    </p>
                  </div>

                  <ChevronRight
                    className="size-4 text-muted-foreground transition-transform duration-150 ease-out group-hover:translate-x-0.5 group-hover:text-foreground md:order-last"
                    aria-hidden
                  />

                  {/* Activity strip: one cell a day, ink by how many runs. */}
                  <div
                    className="col-span-2 flex h-5 items-end gap-0.5 md:col-span-1"
                    role="img"
                    aria-label={
                      entry
                        ? `Runs over the last seven days: ${entry.week.join(', ')}`
                        : 'No runs in the last seven days'
                    }
                  >
                    {(entry?.week ?? [0, 0, 0, 0, 0, 0, 0]).map((count, day) => (
                      <span
                        key={day}
                        className={cn(
                          'flex-1 rounded-t-sm',
                          count === 0 ? 'bg-muted' : 'bg-foreground',
                        )}
                        style={{
                          height: count === 0 ? '3px' : `${Math.max(25, (count / maxDay) * 100)}%`,
                          opacity: count === 0 ? 1 : 0.45 + 0.55 * (count / maxDay),
                        }}
                      />
                    ))}
                  </div>

                  <Figure label="Recent runs" value={entry ? entry.runs.toLocaleString('en-US') : '0'} />
                  <Figure label="Last run" value={entry?.last ? ago(entry.last) : 'never'} muted={!entry} />
                  <Figure
                    label="Recent spend"
                    value={entry ? `$${entry.cost.toFixed(6)}` : '—'}
                    muted={!entry}
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** A figure that labels itself on a phone and sits under its column heading on a wide screen. */
function Figure({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="col-span-2 flex items-baseline justify-between gap-3 md:col-span-1 md:block md:text-right">
      <span className="text-xs text-muted-foreground md:hidden">{label}</span>
      <span className={cn('tabular text-sm', muted ? 'text-muted-foreground' : 'font-medium')}>
        {value}
      </span>
    </div>
  );
}
