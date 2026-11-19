'use client';

/**
 * Every run in the workspace (roadmap Section 10: `runs`, Section 12 sidebar).
 *
 * The strip of numbers at the top is the question people actually arrive with:
 * is anything running, did anything fail, and what has this cost me. The list
 * below answers "which one".
 */
import { Activity, AlertTriangle, CheckCircle2, FileText, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { StatusBadge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { EmptyState, ListSkeleton } from '@/components/ui/states';
import { useAgents, useRuns } from '@/lib/agents';
import { cn, formatCost } from '@/lib/utils';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
] as const;

type Filter = (typeof FILTERS)[number]['value'];

const ACTIVE = new Set(['running', 'queued', 'awaiting_approval']);

export default function RunsPage() {
  const { data: runs, isLoading } = useRuns();
  const { data: agents } = useAgents();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const agentName = (agentId: string) =>
    agents?.find((agent) => agent.id === agentId)?.name ?? 'Unknown agent';

  const stats = useMemo(() => {
    const all = runs ?? [];
    return {
      total: all.length,
      active: all.filter((run) => ACTIVE.has(run.status)).length,
      failed: all.filter((run) => run.status === 'failed').length,
      cost: all.reduce((sum, run) => sum + Number(run.estimatedCostUsd), 0),
      tokens: all.reduce((sum, run) => sum + run.totalTokens, 0),
    };
  }, [runs]);

  const visible = useMemo(() => {
    const all = runs ?? [];

    const byStatus =
      filter === 'all'
        ? all
        : filter === 'active'
          ? all.filter((run) => ACTIVE.has(run.status))
          : all.filter((run) => run.status === filter);

    const needle = query.trim().toLowerCase();
    if (!needle) return byStatus;

    /**
     * Matched against everything visible on the row.
     *
     * The agent name and model are included deliberately: "which of the
     * researcher's runs failed" is as common a question as searching for
     * words in the prompt, and both are on screen, so both should be
     * searchable.
     */
    return byStatus.filter((run) => {
      const haystack = [
        run.input,
        run.output ?? '',
        run.error ?? '',
        run.model,
        // Looked up here rather than through the helper above: that function
        // is recreated every render, so depending on it would defeat the memo.
        agents?.find((agent) => agent.id === run.agentId)?.name ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [runs, filter, query, agents]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        eyebrow="Operate"
        title="Runs"
        description="Every execution in this workspace, with what it did and what it cost."
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Runs" value={stats.total.toLocaleString()} />
        <Stat
          label="Active"
          value={stats.active.toLocaleString()}
          hint={stats.active > 0 ? 'in flight now' : 'nothing running'}
        />
        <Stat label="Tokens" value={stats.tokens.toLocaleString()} />
        <Stat label="Estimated cost" value={formatCost(stats.cost)} hint="all time" />
      </div>

      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search runs by prompt, answer, error, agent or model"
          aria-label="Search runs"
          className="pl-10"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((entry) => {
          const count =
            entry.value === 'all'
              ? stats.total
              : entry.value === 'active'
                ? stats.active
                : (runs ?? []).filter((run) => run.status === entry.value).length;

          return (
            <button
              key={entry.value}
              type="button"
              onClick={() => setFilter(entry.value)}
              aria-pressed={filter === entry.value}
              className={cn(
                'flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-all duration-150 ease-out',
                filter === entry.value
                  ? 'border-primary bg-primary-subtle text-primary shadow-subtle'
                  : 'border-border bg-card text-muted-foreground hover:border-border-strong hover:text-foreground',
              )}
            >
              {entry.label}
              <span className="tabular text-[11px] text-muted-foreground">{count}</span>
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <ListSkeleton rows={4} />
      ) : !runs || runs.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No runs yet"
          description="Open an agent and send it a message. Every step it takes will show up here."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={filter === 'failed' ? CheckCircle2 : Activity}
          title={
            query
              ? 'No run matches that'
              : filter === 'failed'
                ? 'Nothing has failed'
                : `No ${filter} runs`
          }
          description={
            query
              ? `Nothing in ${filter === 'all' ? 'this workspace' : `the ${filter} runs`} contains "${query}".`
              : filter === 'failed'
                ? 'Every run in this workspace finished or was cancelled deliberately.'
                : 'Try a different filter.'
          }
        />
      ) : (
        <ul className="space-y-2.5">
          {visible.map((run, index) => (
            <li
              key={run.id}
              className="animate-in-up"
              style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
            >
              <Link
                href={`/runs/${run.id}`}
                className="group block rounded-lg bg-card px-4 py-3.5 transition-colors duration-150 hover:bg-accent"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 flex-1 truncate text-sm font-medium">
                    {run.input || <span className="text-muted-foreground">(no input)</span>}
                  </p>
                  {/* Finished runs carry no badge, so the ones that need a look stand out. */}
                  {run.status === 'completed' ? (
                    <span className="tabular shrink-0 text-sm font-medium">
                      {formatCost(run.estimatedCostUsd)}
                    </span>
                  ) : (
                    <StatusBadge status={run.status} className="shrink-0" />
                  )}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground/80">{agentName(run.agentId)}</span>
                  <Dot />
                  <span className="font-mono">{run.model}</span>
                  <Dot />
                  <span className="tabular">
                    {run.iterations} step{run.iterations === 1 ? '' : 's'}
                  </span>
                  <Dot />
                  <span className="tabular">{run.totalTokens.toLocaleString()} tokens</span>
                  {/* A finished run already shows its cost on the right. */}
                  {run.status === 'completed' ? null : (
                    <>
                      <Dot />
                      <span className="tabular">{formatCost(run.estimatedCostUsd)}</span>
                    </>
                  )}
                </div>

                {run.error ? (
                  <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-destructive-subtle px-2.5 py-2">
                    <AlertTriangle
                      className="mt-0.5 size-3.5 shrink-0 text-destructive"
                      aria-hidden
                    />
                    <p className="min-w-0 text-xs leading-relaxed text-destructive">{run.error}</p>
                  </div>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Dot() {
  return (
    <span className="text-muted-foreground/40" aria-hidden>
      ·
    </span>
  );
}
