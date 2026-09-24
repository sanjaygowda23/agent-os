'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCreateWorkspace, useWorkspaces } from '@/lib/workspaces';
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

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Workspaces</h1>
        <p className="text-sm text-muted-foreground">
          A workspace is the boundary for agents, knowledge and runs.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Create a workspace</CardTitle>
          <CardDescription>You become its owner.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="flex items-end gap-3">
            <div className="flex-1 space-y-2">
              <Label htmlFor="workspace-name">Name</Label>
              <Input
                id="workspace-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Acme Research"
                maxLength={120}
              />
            </div>
            <Button type="submit" disabled={createWorkspace.isPending || !name.trim()}>
              {createWorkspace.isPending ? 'Creating…' : 'Create'}
            </Button>
          </form>

          {createWorkspace.isError ? (
            <p className="mt-3 text-sm text-destructive">
              {(createWorkspace.error as Error).message}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your workspaces</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !workspaces || workspaces.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No workspaces yet. Create one above to get started.
            </p>
          ) : (
            workspaces.map((workspace) => (
              <div
                key={workspace.id}
                className="flex items-center justify-between rounded-md border px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium">{workspace.name}</p>
                  <p className="text-xs text-muted-foreground">
                    /{workspace.slug} · {workspace.role}
                  </p>
                </div>
                {workspace.id === activeWorkspaceId ? (
                  <span className="rounded bg-accent px-2 py-1 text-xs font-medium">Active</span>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveWorkspace(workspace.id)}
                  >
                    Switch
                  </Button>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
