'use client';

/**
 * React Query hooks for workspaces (roadmap Section 8: React Query for server
 * state).
 */
import type { CreateWorkspaceInput, WorkspaceWithRole } from '@agent-os/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from './api';

export const workspaceKeys = {
  all: ['workspaces'] as const,
  current: (id: string | null) => ['workspaces', 'current', id] as const,
  members: (id: string | null) => ['workspaces', 'members', id] as const,
};

export function useWorkspaces() {
  return useQuery({
    queryKey: workspaceKeys.all,
    queryFn: () => apiFetch<{ workspaces: WorkspaceWithRole[] }>('/api/workspaces'),
    select: (data) => data.workspaces,
  });
}

export function useCreateWorkspace() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateWorkspaceInput) =>
      apiFetch<{ workspace: WorkspaceWithRole }>('/api/workspaces', {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
    },
  });
}

export function useCurrentWorkspace(workspaceId: string | null) {
  return useQuery({
    queryKey: workspaceKeys.current(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () =>
      apiFetch<{ workspace: WorkspaceWithRole }>('/api/workspaces/current', { workspaceId }),
    select: (data) => data.workspace,
  });
}
