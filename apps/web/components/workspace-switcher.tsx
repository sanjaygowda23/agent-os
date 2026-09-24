'use client';

import { ChevronsUpDown } from 'lucide-react';

import { useWorkspaces } from '@/lib/workspaces';
import { useWorkspaceStore } from '@/stores/workspace-store';

/** Switches the active workspace (roadmap Section 10: workspace boundary). */
export function WorkspaceSwitcher() {
  const { data: workspaces, isLoading } = useWorkspaces();
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((state) => state.setActiveWorkspace);

  if (isLoading) {
    return <div className="h-9 w-56 animate-pulse rounded-md bg-muted" />;
  }

  if (!workspaces || workspaces.length === 0) {
    return <span className="text-sm text-muted-foreground">No workspace</span>;
  }

  return (
    <div className="relative">
      <select
        aria-label="Active workspace"
        value={activeWorkspaceId ?? ''}
        onChange={(event) => setActiveWorkspace(event.target.value || null)}
        className="h-9 w-56 appearance-none rounded-md border border-input bg-background pl-3 pr-8 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {workspaces.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
          </option>
        ))}
      </select>
      <ChevronsUpDown className="pointer-events-none absolute right-2 top-2.5 h-4 w-4 text-muted-foreground" />
    </div>
  );
}
