'use client';

import { Check, Layers, Plus } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FieldError, Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/states';
import { useCreateWorkspace, useWorkspaces } from '@/lib/workspaces';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace-store';

export default function WorkspacesPage() {
  const { data: workspaces, isLoading } = useWorkspaces();
  const createWorkspace = useCreateWorkspace();
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((state) => state.setActiveWorkspace);
  const [name, setName] = useState('');

  // Choosing a default lives in the app layout, so it happens wherever the
  // user lands rather than only on this page.

  const handleCreate = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;

    createWorkspace.mutate(
      { name: name.trim() },
      {
        onSuccess: ({ workspace }) => {
          setName('');
          setActiveWorkspace(workspace.id);
        },
      },
    );
  };

  const isFirstRun = !isLoading && (!workspaces || workspaces.length === 0);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Workspace"
        title={isFirstRun ? 'Create your first workspace' : 'Workspaces'}
        description="A workspace is the boundary for agents, knowledge and runs. Nothing crosses between them."
      />

      <Card
        variant={isFirstRun ? 'raised' : 'default'}
        className={isFirstRun ? 'relative overflow-hidden' : undefined}
      >
        {isFirstRun ? <div className="aurora opacity-30" aria-hidden /> : null}
        <CardHeader className="relative">
          <CardTitle className="flex items-center gap-2">
            <Plus className="size-4 text-primary" aria-hidden />
            Create a workspace
          </CardTitle>
          <CardDescription>You become its owner.</CardDescription>
        </CardHeader>
        <CardContent className="relative">
          <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[14rem] flex-1 space-y-2">
              <Label htmlFor="workspace-name">Name</Label>
              <Input
                id="workspace-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Acme Research"
                maxLength={120}
                autoFocus={isFirstRun}
              />
            </div>
            <Button type="submit" loading={createWorkspace.isPending} disabled={!name.trim()}>
              Create
            </Button>
          </form>

          {createWorkspace.isError ? (
            <FieldError className="mt-3">{(createWorkspace.error as Error).message}</FieldError>
          ) : null}
        </CardContent>
      </Card>

      {isLoading ? (
        <ListSkeleton rows={2} />
      ) : isFirstRun ? null : (
        <div className="space-y-2.5">
          {workspaces!.map((workspace, index) => {
            const isActive = workspace.id === activeWorkspaceId;

            return (
              <div
                key={workspace.id}
                className={cn(
                  'animate-in-up flex items-center gap-3.5 rounded-xl border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out',
                  isActive ? 'border-primary-muted bg-primary-subtle' : 'border-border',
                )}
                style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
              >
                <span
                  className={cn(
                    'grid size-10 shrink-0 place-items-center rounded-lg text-sm font-semibold',
                    isActive
                      ? 'bg-primary text-primary-foreground shadow-glow'
                      : 'bg-muted text-muted-foreground',
                  )}
                  aria-hidden
                >
                  {workspace.name.charAt(0).toUpperCase()}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{workspace.name}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="font-mono">/{workspace.slug}</span>
                    <span className="text-muted-foreground/40" aria-hidden>
                      ·
                    </span>
                    <Badge tone="outline" size="sm" className="capitalize">
                      {workspace.role}
                    </Badge>
                  </p>
                </div>

                {isActive ? (
                  <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-primary">
                    <Check className="size-3.5" aria-hidden />
                    Active
                  </span>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveWorkspace(workspace.id)}
                  >
                    <Layers />
                    Switch
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
