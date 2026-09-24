'use client';

/** Saved workflows (roadmap Section 3 Phase 8). */
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/states';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCreateWorkflow, useDeleteWorkflow, useWorkflows } from '@/lib/workflows';

export default function WorkflowsPage() {
  const { data: workflows, isLoading } = useWorkflows();
  const create = useCreateWorkflow();
  const remove = useDeleteWorkflow();
  const [name, setName] = useState('');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;

    create.mutate(
      { name: name.trim(), description: '', graph: { nodes: [], edges: [] } },
      { onSuccess: () => setName('') },
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Operate"
        title="Workflows"
        description="Arrange agents, tools, conditions and approvals into a graph, then run it."
      />

      <Card>
        <CardHeader>
          <CardTitle>New workflow</CardTitle>
          <CardDescription>You build the graph on the next screen.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex items-end gap-3">
            <div className="flex-1 space-y-2">
              <Label htmlFor="workflow-name">Name</Label>
              <Input
                id="workflow-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Research and report"
              />
            </div>
            <Button type="submit" disabled={create.isPending || !name.trim()}>
              {create.isPending ? 'Creating…' : 'Create'}
            </Button>
          </form>

          {create.isError ? (
            <p className="mt-3 text-sm text-destructive">{(create.error as Error).message}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your workflows</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <ListSkeleton rows={2} />
          ) : !workflows || workflows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No workflows yet.</p>
          ) : (
            workflows.map((workflow) => (
              <div
                key={workflow.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated"
              >
                <Link href={`/workflows/${workflow.id}`} className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{workflow.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {workflow.graph.nodes.length} node
                    {workflow.graph.nodes.length === 1 ? '' : 's'}
                    {workflow.runCount > 0
                      ? ` · ${workflow.runCount} run${workflow.runCount === 1 ? '' : 's'}`
                      : ' · never run'}
                  </p>
                </Link>

                <Button variant="ghost" size="sm" onClick={() => remove.mutate(workflow.id)}>
                  Delete
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
