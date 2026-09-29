'use client';

/** React Query hooks for approvals, tasks and artifacts (Section 3 Phase 7). */
import type { Approval, Artifact, CreateTaskInput, Task, UpdateTaskInput } from '@agent-os/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from './api';
import { useWorkspaceStore } from '@/stores/workspace-store';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export const opsKeys = {
  approvals: (ws: string | null) => ['approvals', ws] as const,
  tasks: (ws: string | null) => ['tasks', ws] as const,
  artifacts: (ws: string | null) => ['artifacts', ws] as const,
};

function useWorkspaceId(): string | null {
  return useWorkspaceStore((state) => state.activeWorkspaceId);
}

/**
 * Pending approvals.
 *
 * Polled: a run pauses waiting for one of these, so a stale list means
 * somebody is blocked without knowing it.
 */
export function usePendingApprovals() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: opsKeys.approvals(workspaceId),
    enabled: Boolean(workspaceId),
    refetchInterval: 5000,
    queryFn: () =>
      apiFetch<{ approvals: Approval[] }>('/api/approvals?status=pending', { workspaceId }),
    select: (data) => data.approvals,
  });
}

export function useDecideApproval() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, approved, reason }: { id: string; approved: boolean; reason?: string }) =>
      apiFetch<{ approval: Approval }>(`/api/approvals/${id}`, {
        method: 'POST',
        body: { approved, reason },
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: opsKeys.approvals(workspaceId) });
    },
  });
}

export function useTasks() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: opsKeys.tasks(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () => apiFetch<{ tasks: Task[] }>('/api/tasks', { workspaceId }),
    select: (data) => data.tasks,
  });
}

export function useCreateTask() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateTaskInput) =>
      apiFetch<{ task: Task }>('/api/tasks', { method: 'POST', body: input, workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: opsKeys.tasks(workspaceId) });
    },
  });
}

export function useUpdateTask() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, ...input }: UpdateTaskInput & { id: string }) =>
      apiFetch<{ task: Task }>(`/api/tasks/${id}`, { method: 'PATCH', body: input, workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: opsKeys.tasks(workspaceId) });
    },
  });
}

export function useDeleteTask() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/tasks/${id}`, { method: 'DELETE', workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: opsKeys.tasks(workspaceId) });
    },
  });
}

export function useRunTask() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ runId: string }>(`/api/tasks/${id}/run`, { method: 'POST', workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: opsKeys.tasks(workspaceId) });
    },
  });
}

export function useArtifacts() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: opsKeys.artifacts(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () => apiFetch<{ artifacts: Artifact[] }>('/api/artifacts', { workspaceId }),
    select: (data) => data.artifacts,
  });
}

export function useDeleteArtifact() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/artifacts/${id}`, { method: 'DELETE', workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: opsKeys.artifacts(workspaceId) });
    },
  });
}

/** Artifact downloads go through a normal navigation, with the session cookie. */
export function artifactDownloadUrl(artifactId: string): string {
  return `${API_URL}/api/artifacts/${artifactId}/download`;
}
