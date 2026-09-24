'use client';

/**
 * Every run in the workspace (roadmap Section 10: `runs`, Section 12 sidebar).
 * The per-run execution timeline built on `run_events` is build step 9.
 */
import Link from 'next/link';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAgents, useRuns } from '@/lib/agents';

const STATUS_STYLES: Record<string, string> = {
  completed: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  failed: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  cancelled: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  running: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  awaiting_approval:
    'bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200',
  queued: 'bg-muted text-muted-foreground',
};

export default function RunsPage() {
  const { data: runs, isLoading } = useRuns();
  const { data: agents } = useAgents();

  const agentName = (agentId: string) =>
    agents?.find((agent) => agent.id === agentId)?.name ?? 'Unknown agent';

  const totalCost = (runs ?? []).reduce((sum, run) => sum + Number(run.estimatedCostUsd), 0);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
        <p className="text-sm text-muted-foreground">
          {runs?.length ?? 0} run{runs?.length === 1 ? '' : 's'} · est. ${totalCost.toFixed(4)} total
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !runs || runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No runs yet.</p>
          ) : (
            runs.map((run) => (
              <Link
                key={run.id}
                href={`/runs/${run.id}`}
                className="block rounded-md border px-4 py-3 transition-colors hover:bg-accent"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="truncate text-sm font-medium">{run.input || '(no input)'}</p>
                  <span
                    className={`shrink-0 rounded px-2 py-1 text-xs ${
                      STATUS_STYLES[run.status] ?? 'bg-muted'
                    }`}
                  >
                    {run.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {agentName(run.agentId)} · {run.model} · {run.iterations} iteration
                  {run.iterations === 1 ? '' : 's'} · {run.totalTokens.toLocaleString()} tokens ·
                  est. ${Number(run.estimatedCostUsd).toFixed(6)}
                </p>
                {run.error ? <p className="mt-1 text-xs text-destructive">{run.error}</p> : null}
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
