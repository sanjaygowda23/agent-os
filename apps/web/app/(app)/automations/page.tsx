'use client';

/**
 * Automations (roadmap Section 12 sidebar).
 *
 * The scheduled half of Tasks — same records, filtered to the ones that
 * repeat, because "what runs on its own?" is a different question from
 * "what did I queue?".
 */
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAgents } from '@/lib/agents';
import { useTasks, useUpdateTask } from '@/lib/operations';
import { useWorkflows } from '@/lib/workflows';

export default function AutomationsPage() {
  const { data: workflows } = useWorkflows();
  const { data: tasks, isLoading } = useTasks();
  const { data: agents } = useAgents();
  const update = useUpdateTask();

  const scheduled = tasks?.filter((task) => task.kind === 'scheduled') ?? [];
  const agentName = (id: string) => agents?.find((agent) => agent.id === id)?.name ?? 'Unknown';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Operate"
        title="Automations"
        description="Scheduled tasks, and workflows you have arranged as a graph."
      />

      {/* Section 12 fixes the sidebar at ten entries, so the workflow
          builder lives here rather than becoming an eleventh. */}
      <Card>
        <CardHeader>
          <CardTitle>Workflows</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {!workflows || workflows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No workflows yet.{' '}
              <Link href="/workflows" className="underline underline-offset-4">
                Build one
              </Link>{' '}
              from agent, tool, condition, parallel, approval and end nodes.
            </p>
          ) : (
            <>
              {workflows.map((workflow) => (
                <Link
                  key={workflow.id}
                  href={`/workflows/${workflow.id}`}
                  className="block rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated"
                >
                  <p className="text-sm font-medium">{workflow.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {workflow.graph.nodes.length} node
                    {workflow.graph.nodes.length === 1 ? '' : 's'}
                    {workflow.runCount > 0
                      ? ` · ${workflow.runCount} run${workflow.runCount === 1 ? '' : 's'}`
                      : ' · never run'}
                  </p>
                </Link>
              ))}
              <Link href="/workflows" className="block pt-1 text-xs underline underline-offset-4">
                Manage workflows
              </Link>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Scheduled</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <ListSkeleton rows={2} />
          ) : scheduled.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing scheduled.{' '}
              <Link href="/tasks" className="underline underline-offset-4">
                Create a task
              </Link>{' '}
              with a cron expression to automate it.
            </p>
          ) : (
            scheduled.map((task) => (
              <div
                key={task.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">{task.name}</p>
                    <code className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                      {task.cronExpression}
                    </code>
                    {!task.enabled ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">paused</span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {agentName(task.agentId)}
                    {task.lastRunAt
                      ? ` · last ran ${new Date(task.lastRunAt).toLocaleString()}`
                      : ' · never run'}
                  </p>
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => update.mutate({ id: task.id, enabled: !task.enabled })}
                >
                  {task.enabled ? 'Pause' : 'Resume'}
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
