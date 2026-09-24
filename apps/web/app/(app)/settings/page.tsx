'use client';

/**
 * Workspace settings — the one Section 12 sidebar destination that exists in
 * Step 1. Agent configuration (prompts, models, tools, permissions) is a
 * separate Section 12 page that arrives with Step 2.
 */
import type { WorkspaceMemberWithUser } from '@agent-os/types';
import { useQuery } from '@tanstack/react-query';
import { Settings as SettingsIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ListSkeleton } from '@/components/ui/states';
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
    return (
      <div className="mx-auto max-w-3xl">
        <EmptyState
          icon={SettingsIcon}
          title="Select a workspace first"
          description="Settings apply to one workspace at a time."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        description={workspace?.name ? `Configuration for ${workspace.name}.` : 'Configuration.'}
      />

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>Who can access this workspace, and with what role.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {isLoading ? (
            <ListSkeleton rows={2} />
          ) : (
            members?.map((member) => (
              <div
                key={member.id}
                className="flex items-center gap-3.5 rounded-xl border border-border bg-surface px-4 py-3"
              >
                <span
                  className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-subtle text-sm font-semibold text-primary"
                  aria-hidden
                >
                  {(member.user.name || member.user.email).charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {member.user.name || member.user.email}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{member.user.email}</p>
                </div>
                <Badge tone={member.role === 'owner' ? 'brand' : 'neutral'} className="capitalize">
                  {member.role}
                </Badge>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
