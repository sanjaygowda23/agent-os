'use client';

/**
 * React Query hooks for workspaces (roadmap Section 8: React Query for server
 * state).
 */
import type {
  AddMemberInput,
  CreateWorkspaceInput,
  WorkspaceMemberWithUser,
  WorkspaceRole,
  WorkspaceWithRole,
} from '@agent-os/types';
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

export function useMembers(workspaceId: string | null) {
  return useQuery({
    queryKey: workspaceKeys.members(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () =>
      apiFetch<{ members: WorkspaceMemberWithUser[] }>('/api/workspaces/current/members', {
        workspaceId,
      }),
    select: (data) => data.members,
  });
}

/**
 * Add someone who already has an account.
 *
 * There is no invitation flow: the API looks the email up and refuses one
 * that has not signed up, with a message saying so.
 */
export function useAddMember(workspaceId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: AddMemberInput) =>
      apiFetch<{ member: WorkspaceMemberWithUser }>('/api/workspaces/current/members', {
        method: 'POST',
        body: input,
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.members(workspaceId) });
    },
  });
}

export function useUpdateMemberRole(workspaceId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: Exclude<WorkspaceRole, 'owner'> }) =>
      apiFetch<unknown>(`/api/workspaces/current/members/${memberId}`, {
        method: 'PATCH',
        body: { role },
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.members(workspaceId) });
    },
  });
}

export function useRemoveMember(workspaceId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (memberId: string) =>
      apiFetch<void>(`/api/workspaces/current/members/${memberId}`, {
        method: 'DELETE',
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.members(workspaceId) });
    },
  });
}

/**
 * Delete the active workspace. Owner only; the API refuses anyone else.
 *
 * Nothing picks the next workspace here: the (app) layout already moves the
 * selection to a remaining workspace when the active one leaves the list, so
 * refreshing the list is enough, and there is one rule for it rather than two.
 */
export function useDeleteWorkspace(workspaceId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => apiFetch<void>('/api/workspaces/current', { method: 'DELETE', workspaceId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      // Everything cached for it names an id that no longer exists.
      queryClient.removeQueries({
        predicate: (query) => query.queryKey.includes(workspaceId),
      });
    },
  });
}
