'use client';

/**
 * Tasks (roadmap Section 10: `tasks`; Section 3 Phase 7: scheduled/cron tasks;
 * Section 12 sidebar).
 *
 * Pending approvals sit at the top, because a paused run is the most
 * time-sensitive thing on this page.
 */
import type { TaskKind } from '@agent-os/types';
import { useState } from 'react';

import { ApprovalQueue } from '@/components/approval-queue';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/states';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAgents } from '@/lib/agents';
import {
  useCreateTask,
  useDeleteTask,
  useRunTask,
  useTasks,
  useUpdateTask,
} from '@/lib/operations';

export default function TasksPage() {
  const { data: tasks, isLoading } = useTasks();
  const { data: agents } = useAgents();
  const create = useCreateTask();
  const update = useUpdateTask();
  const remove = useDeleteTask();
  const runNow = useRunTask();

  const [name, setName] = useState('');
  const [agentId, setAgentId] = useState('');
  const [kind, setKind] = useState<TaskKind>('once');
  const [cron, setCron] = useState('0 9 * * 1');
  const [input, setInput] = useState('');

  const selectedAgent = agentId || agents?.[0]?.id || '';

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !selectedAgent || !input.trim()) return;

    create.mutate(
      {
        agentId: selectedAgent,
        name: name.trim(),
        kind,
        cronExpression: kind === 'scheduled' ? cron.trim() : null,
        input: input.trim(),
        enabled: true,
      },
      {
        onSuccess: () => {
          setName('');
          setInput('');
        },
      },
    );
  };

  const agentName = (id: string) => agents?.find((agent) => agent.id === id)?.name ?? 'Unknown';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Operate"
        title="Tasks"
        description="Work that runs in the background, now or on a schedule."
      />

      <ApprovalQueue />

      <Card>
        <CardHeader>
          <CardTitle>New task</CardTitle>
          <CardDescription>
            A one-off runs immediately in the background. A scheduled task repeats on a cron.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="task-name">Name</Label>
                <Input
                  id="task-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Weekly framework digest"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="task-agent">Agent</Label>
                <Select
                  id="task-agent"
                  value={selectedAgent}
                  onChange={(event) => setAgentId(event.target.value)}
                >
                  {agents?.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="task-kind">Kind</Label>
                <Select
                  id="task-kind"
                  value={kind}
                  onChange={(event) => setKind(event.target.value as TaskKind)}
                >
                  <option value="once">Run once, in the background</option>
                  <option value="scheduled">Repeat on a schedule</option>
                </Select>
              </div>

              {kind === 'scheduled' ? (
                <div className="space-y-2">
                  <Label htmlFor="task-cron">Cron</Label>
                  <Input
                    id="task-cron"
                    value={cron}
                    onChange={(event) => setCron(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    minute hour day month weekday — <code>0 9 * * 1</code> is 9am on Mondays.
                  </p>
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="task-input">Message to the agent</Label>
              <Textarea
                id="task-input"
                rows={3}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Summarise new agent frameworks and save a PDF report."
              />
            </div>

            {create.isError ? (
              <p className="text-sm text-destructive">{(create.error as Error).message}</p>
            ) : null}

            <Button type="submit" disabled={create.isPending || !name.trim() || !input.trim()}>
              {create.isPending ? 'Creating…' : 'Create task'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your tasks</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <ListSkeleton rows={2} />
          ) : !tasks || tasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">No tasks yet.</p>
          ) : (
            tasks.map((task) => (
              <div
                key={task.id}
                className="rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium">{task.name}</p>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        {task.kind}
                      </span>
                      {!task.enabled ? (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">paused</span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {agentName(task.agentId)}
                      {task.cronExpression ? ` · ${task.cronExpression}` : ''}
                      {task.runCount > 0
                        ? ` · ${task.runCount} run${task.runCount === 1 ? '' : 's'}`
                        : ''}
                      {task.lastStatus ? ` · last ${task.lastStatus}` : ''}
                    </p>
                    <p className="mt-1 truncate text-xs text-muted-foreground">{task.input}</p>
                  </div>

                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={runNow.isPending}
                      onClick={() => runNow.mutate(task.id)}
                    >
                      Run now
                    </Button>
                    {task.kind === 'scheduled' ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => update.mutate({ id: task.id, enabled: !task.enabled })}
                      >
                        {task.enabled ? 'Pause' : 'Resume'}
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="sm" onClick={() => remove.mutate(task.id)}>
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
