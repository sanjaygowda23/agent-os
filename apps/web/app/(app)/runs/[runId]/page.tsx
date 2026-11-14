'use client';

/**
 * One run's execution timeline (roadmap Section 12).
 *
 * The roadmap's closing line is that the UI should be built around the
 * runtime's execution events. This page is the clearest expression of that:
 * it renders `run_events` and nothing else.
 */
import { ArrowLeft, Ban, FileText } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo } from 'react';

import { Markdown } from '@/components/markdown';
import { platesFromEvents } from '@/components/run-plates';
import { RunStackScene } from '@/components/run-stack-scene';
import { RunTimeline } from '@/components/run-timeline';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Stat, useDocumentTitle } from '@/components/ui/page-header';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { useCancelRun } from '@/lib/agents';
import { useRun, useRunEventsLive } from '@/lib/runs';

export default function RunDetailPage() {
  const params = useParams<{ runId: string }>();
  const runId = params.runId;

  const { data: run, isLoading } = useRun(runId);
  useDocumentTitle(run ? `Run: ${run.input.slice(0, 40) || 'untitled'}` : null);
  const cancel = useCancelRun();

  // Only poll while the run can still change.
  const active = run ? !['completed', 'failed', 'cancelled'].includes(run.status) : false;
  const { data: events } = useRunEventsLive(runId, active);
  const plates = useMemo(() => platesFromEvents(events ?? []), [events]);
  const timelineSteps = useMemo(() => platesFromEvents(events ?? [], Infinity).length, [events]);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <Skeleton className="h-8 w-2/3" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-[74px] rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  if (!run) {
    return (
      <div className="mx-auto max-w-3xl">
        <EmptyState
          icon={FileText}
          title="Run not found"
          description="It may belong to another workspace, or have been deleted."
          action={
            <Button variant="outline" asChild>
              <Link href="/runs">
                <ArrowLeft />
                Back to runs
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link
          href="/runs"
          className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          Runs
        </Link>

        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] font-semibold leading-snug tracking-[-0.02em]">
              {run.input || 'Run'}
            </h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <StatusBadge status={run.status} />
              <span className="font-mono text-xs text-muted-foreground">{run.model}</span>
            </div>
          </div>

          {active ? (
            <Button
              variant="outline"
              size="sm"
              loading={cancel.isPending}
              onClick={() => cancel.mutate(run.id)}
              className="text-destructive hover:border-destructive/40 hover:bg-destructive-subtle"
            >
              <Ban />
              Cancel run
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Steps" value={run.iterations} />
        <Stat label="Tokens" value={run.totalTokens.toLocaleString()} />
        <Stat label="Cost" value={`$${Number(run.estimatedCostUsd).toFixed(6)}`} hint="estimated" />
        <Stat label="Events" value={(events ?? []).length} />
      </div>

      {/*
        The run as an object: the same stack the landing page draws, built here
        from this run's own events. While the run is live, each new step lands
        on top as its event arrives, and a gated call glows until someone
        decides it in the approval queue.
      */}
      {plates.length > 0 ? (
        <div className="ink-field overflow-hidden rounded-lg">
          <div className="flex items-baseline justify-between px-5 pt-4">
            <p className="text-sm font-medium">The run, step by step</p>
            <p className="text-xs text-muted-foreground">
              {plates.length < timelineSteps
                ? `Latest ${plates.length} of ${timelineSteps} steps`
                : `${plates.length} steps`}
            </p>
          </div>
          <RunStackScene
            plates={plates}
            label={`This run drawn as a stack of ${plates.length} steps.`}
            className="h-[20rem] sm:h-[24rem]"
          />
        </div>
      ) : null}

      {run.error ? <ErrorState error={new Error(run.error)} /> : null}

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle>Timeline</CardTitle>
          {active ? (
            <span className="flex items-center gap-1.5 text-xs font-medium text-info">
              <span className="pulse-dot size-1.5 rounded-full bg-current" aria-hidden />
              Live
            </span>
          ) : null}
        </CardHeader>
        <CardContent>
          <RunTimeline events={events ?? []} live={active} />
        </CardContent>
      </Card>

      {run.output ? (
        <Card variant="raised">
          <CardHeader>
            <CardTitle>Result</CardTitle>
          </CardHeader>
          <CardContent>
            <Markdown content={run.output} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
