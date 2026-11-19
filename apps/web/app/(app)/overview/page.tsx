'use client';

/**
 * The signed-in landing page.
 *
 * Sign-in used to drop you on /workspaces, which is administrative — it
 * answers "which tenant am I in", not "what is happening". This answers the
 * four questions an operator actually arrives with: is anything running, is
 * anything waiting on me, did anything fail, and what has it cost.
 *
 * Composed entirely from endpoints that already exist. No new API surface.
 */
import { Activity, AlertTriangle, ArrowRight, Bot, Database, Plus, Wrench } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';

import { ApprovalQueue } from '@/components/approval-queue';
import { CostByDay, RecentRuns } from '@/components/overview-panels';
import { SAMPLE_PLATES } from '@/components/run-plates';
import { RunStackScene } from '@/components/run-stack-scene';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { EmptyState, ListSkeleton } from '@/components/ui/states';
import { useAgents, useRuns } from '@/lib/agents';
import { useKnowledgeStats } from '@/lib/knowledge';
import { usePendingApprovals } from '@/lib/operations';
import { formatCost } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace-store';

const ACTIVE = new Set(['running', 'queued', 'awaiting_approval']);

export default function OverviewPage() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const { data: runs, isLoading } = useRuns();
  const { data: agents } = useAgents();
  const { data: knowledge } = useKnowledgeStats();
  const { data: approvals } = usePendingApprovals();

  const stats = useMemo(() => {
    const all = runs ?? [];
    // The window is "recent" rather than "all time": the runs endpoint returns
    // the latest 100, so a lifetime total would quietly stop being one.
    const week = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recent = all.filter((run) => new Date(run.createdAt).getTime() >= week);

    return {
      active: all.filter((run) => ACTIVE.has(run.status)).length,
      failed: recent.filter((run) => run.status === 'failed').length,
      runsThisWeek: recent.length,
      cost: recent.reduce((sum, run) => sum + Number(run.estimatedCostUsd), 0),
    };
  }, [runs]);

  if (!workspaceId) {
    return (
      <div className="mx-auto max-w-5xl">
        <EmptyState
          icon={Activity}
          title="Select a workspace first"
          description="Everything here is scoped to one workspace."
          action={
            <Button asChild>
              <Link href="/workspaces">
                <Plus />
                Create a workspace
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  const recent = (runs ?? []).slice(0, 6);
  const hasNothing = !isLoading && (agents ?? []).length === 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        eyebrow="Overview"
        title="What's happening"
        description="Live activity, anything waiting on you, and what the last seven days cost."
        actions={
          <Button asChild>
            <Link href="/agents">
              <Plus />
              New agent
            </Link>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Active now"
          value={stats.active}
          hint={stats.active > 0 ? 'in flight' : 'nothing running'}
        />
        <Stat label="Runs, 7 days" value={stats.runsThisWeek} />
        <Stat
          label="Failed, 7 days"
          value={stats.failed}
          hint={stats.failed === 0 ? 'all clear' : 'needs a look'}
        />
        <Stat label="Cost, 7 days" value={formatCost(stats.cost)} hint="estimated" />
      </div>

      {/* Only renders when something is actually waiting, so the page stays
          quiet on a normal day and shouts on the day it matters. */}
      {approvals && approvals.length > 0 ? (
        <Card variant="accent" className="border-warning/30 bg-warning-subtle">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-warning">
              <AlertTriangle className="size-4" aria-hidden />
              {approvals.length} run{approvals.length === 1 ? '' : 's'} paused, waiting on you
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ApprovalQueue compact />
          </CardContent>
        </Card>
      ) : null}

      {hasNothing ? (
        <FirstRun />
      ) : (
        // minmax(0,…) rather than a plain fr: an fr track keeps
        // min-width:auto, so one long unbroken run input sets the column's
        // minimum and the whole page scrolls sideways instead of the row
        // truncating. grid-cols-1 gives the single phone column the same
        // minmax(0,…) track; without it that column is `auto` and overflows.
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle>Recent runs</CardTitle>
              <Link
                href="/runs"
                className="text-xs font-medium text-primary transition-opacity hover:opacity-80"
              >
                View all →
              </Link>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <ListSkeleton rows={3} />
              ) : recent.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  No runs yet. Open an agent and send it a message.
                </p>
              ) : (
                <RecentRuns runs={recent} agents={agents ?? []} />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Workspace</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Tile icon={Bot} label="Agents" value={(agents ?? []).length} href="/agents" />
              <Tile
                icon={Database}
                label="Documents indexed"
                value={knowledge?.ready ?? 0}
                href="/knowledge"
              />
              <Tile
                icon={Activity}
                label="Chunks searchable"
                value={(knowledge?.chunks ?? 0).toLocaleString()}
                href="/knowledge"
              />
              <Tile icon={Wrench} label="Tool catalogue" value="Browse" href="/tools" />

              {/* Fills the card with the week's spending, from the runs already loaded. */}
              <div className="mt-4 rounded-lg bg-background p-4">
                <CostByDay runs={runs ?? []} />
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

function Tile({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon: typeof Bot;
  label: string;
  value: string | number;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-lg bg-card px-3.5 py-2.5 transition-colors hover:bg-accent"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      <span className="tabular shrink-0 text-sm font-semibold">{value}</span>
    </Link>
  );
}

/** The workspace is empty. Say what to do rather than showing four zeroes. */
function FirstRun() {
  const steps = [
    { icon: Bot, title: 'Create an agent', body: 'A prompt, a model and a name.', href: '/agents' },
    {
      icon: Wrench,
      title: 'Give it tools',
      body: 'Assign them from the agent’s Tools tab.',
      href: '/tools',
    },
    {
      icon: Database,
      title: 'Add knowledge',
      body: 'Upload a document it can search.',
      href: '/knowledge',
    },
  ];

  return (
    <Card variant="raised" className="relative overflow-hidden">
      {/*
        Before the first run there is nothing to show, so show what one will
        look like: the landing page's sample run, stopped at its approval.
        Labelled as a preview so it is never mistaken for activity.
      */}
      <div className="ink-field grid items-center gap-x-6 overflow-hidden sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        {/* Above the stack: on a phone the held plate hovers up toward the text. */}
        <div className="relative z-10 px-6 pt-6 sm:py-8 sm:pl-8">
          <p className="text-sm text-muted-foreground">Preview</p>
          <p className="mt-2 text-2xl font-semibold leading-tight tracking-[-0.02em]">
            Your first run will look like this.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Every step lands as it happens, and anything that writes waits here for you. Open any
            run to see its own stack.
          </p>
        </div>
        <RunStackScene
          plates={SAMPLE_PLATES}
          label="A preview of a run, drawn as a stack of steps, paused at an approval."
          className="mt-16 h-[22rem] sm:mt-0 sm:h-[30rem]"
        />
      </div>

      <CardHeader className="relative">
        <CardTitle>Set up your workspace</CardTitle>
      </CardHeader>
      <CardContent className="relative grid gap-3 sm:grid-cols-3">
        {steps.map(({ icon: Icon, title, body, href }) => (
          <Link
            key={title}
            href={href}
            className="group rounded-lg bg-background p-5 transition-transform duration-200 ease-out hover:-translate-y-0.5"
          >
            <Icon className="size-5 text-muted-foreground" aria-hidden />
            <p className="mt-4 text-base font-medium">{title}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
              Go
              <ArrowRight className="size-3 transition-transform duration-150 ease-out group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}
