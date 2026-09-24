'use client';

/**
 * One run's execution timeline (roadmap Section 12).
 *
 * The roadmap's closing line is that the UI should be built around the
 * runtime's execution events. This page is the clearest expression of that:
 * it renders `run_events` and nothing else.
 */
import { useParams } from 'next/navigation';

import { RunTimeline } from '@/components/run-timeline';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCancelRun } from '@/lib/agents';
import { useRun, useRunEventsLive } from '@/lib/runs';

const STATUS_STYLES: Record<string, string> = {
  completed: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  failed: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  cancelled: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  running: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  awaiting_approval: 'bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200',
  queued: 'bg-muted text-muted-foreground',
};

export default function RunDetailPage() {
  const params = useParams<{ runId: string }>();
  const runId = params.runId;

  const { data: run, isLoading } = useRun(runId);
  const cancel = useCancelRun();

  // Only poll while the run can still change.
  const active = run ? !['completed', 'failed', 'cancelled'].includes(run.status) : false;
  const { data: events } = useRunEventsLive(runId, active);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!run) return <p className="text-sm text-muted-foreground">Run not found.</p>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {run.input || 'Run'}
          </h1>
          <div className="mt-1 flex items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 text-xs ${
                STATUS_STYLES[run.status] ?? 'bg-muted'
              }`}
            >
              {run.status.replace('_', ' ')}
            </span>
            <span className="text-xs text-muted-foreground">
              {run.model} · {run.iterations} step{run.iterations === 1 ? '' : 's'} ·{' '}
              {run.totalTokens.toLocaleString()} tokens · est. $
              {Number(run.estimatedCostUsd).toFixed(6)}
            </span>
          </div>
        </div>

        {active ? (
          <Button
            variant="destructive"
            size="sm"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(run.id)}
          >
            Cancel
          </Button>
        ) : null}
      </div>

      {run.error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3">
          <p className="text-sm text-destructive">{run.error}</p>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <RunTimeline events={events ?? []} live={active} />
        </CardContent>
      </Card>

      {run.output ? (
        <Card>
          <CardHeader>
            <CardTitle>Result</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-sm">{run.output}</p>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
