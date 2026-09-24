'use client';

/**
 * Workspace settings — the one Section 12 sidebar destination that exists in
 * Step 1. Agent configuration (prompts, models, tools, permissions) is a
 * separate Section 12 page that arrives with Step 2.
 */
import type { WorkspaceMemberWithUser } from '@agent-os/types';
import { useQuery } from '@tanstack/react-query';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api';
import { useCurrentWorkspace, workspaceKeys } from '@/lib/workspaces';
import { useWorkspaceStore } from '@/stores/workspace-store';

export default function SettingsPage() {
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const { data: workspace } = useCurrentWorkspace(activeWorkspaceId);

  const { data: members, isLoading } = useQuery({
    queryKey: workspaceKeys.members(activeWorkspaceId),
    enabled: Boolean(activeWorkspaceId),
    queryFn: () =>
      apiFetch<{ members: WorkspaceMemberWithUser[] }>('/api/workspaces/current/members', {
        workspaceId: activeWorkspaceId,
      }),
    select: (data) => data.members,
  });

  if (!activeWorkspaceId) {
    return <p className="text-sm text-muted-foreground">Select a workspace first.</p>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">{workspace?.name ?? 'Workspace'}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>Who can access this workspace, and with what role.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            members?.map((member) => (
              <div
                key={member.id}
                className="flex items-center justify-between rounded-md border px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium">{member.user.name || member.user.email}</p>
                  <p className="text-xs text-muted-foreground">{member.user.email}</p>
                </div>
                <span className="rounded bg-muted px-2 py-1 text-xs font-medium">
                  {member.role}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
