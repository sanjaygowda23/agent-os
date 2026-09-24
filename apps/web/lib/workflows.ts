'use client';

/** React Query hooks for workflows (roadmap Section 3 Phase 8). */
import type {
  CreateWorkflowInput,
  RunEvent,
  UpdateWorkflowInput,
  Workflow,
  WorkflowValidationIssue,
} from '@agent-os/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from './api';
import { useWorkspaceStore } from '@/stores/workspace-store';

export const workflowKeys = {
  all: (ws: string | null) => ['workflows', ws] as const,
  one: (ws: string | null, id: string) => ['workflow', ws, id] as const,
  runEvents: (ws: string | null, runId: string) => ['run-events', ws, runId] as const,
};

function useWorkspaceId(): string | null {
  return useWorkspaceStore((state) => state.activeWorkspaceId);
}

export function useWorkflows() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: workflowKeys.all(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () => apiFetch<{ workflows: Workflow[] }>('/api/workflows', { workspaceId }),
    select: (data) => data.workflows,
  });
}

export function useWorkflow(workflowId: string) {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: workflowKeys.one(workspaceId, workflowId),
    enabled: Boolean(workspaceId && workflowId),
    queryFn: () =>
      apiFetch<{ workflow: Workflow; issues: WorkflowValidationIssue[] }>(
        `/api/workflows/${workflowId}`,
        { workspaceId },
      ),
  });
}

export function useCreateWorkflow() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateWorkflowInput) =>
      apiFetch<{ workflow: Workflow }>('/api/workflows', {
        method: 'POST',
        body: input,
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.all(workspaceId) });
    },
  });
}

export function useSaveWorkflow(workflowId: string) {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: UpdateWorkflowInput) =>
      apiFetch<{ workflow: Workflow; issues: WorkflowValidationIssue[] }>(
        `/api/workflows/${workflowId}`,
        { method: 'PATCH', body: input, workspaceId },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.one(workspaceId, workflowId) });
      void queryClient.invalidateQueries({ queryKey: workflowKeys.all(workspaceId) });
    },
  });
}

export function useDeleteWorkflow() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/workflows/${id}`, { method: 'DELETE', workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.all(workspaceId) });
    },
  });
}

export function useExecuteWorkflow(workflowId: string) {
  const workspaceId = useWorkspaceId();

  return useMutation({
    mutationFn: (input?: string) =>
      apiFetch<{ runId: string }>(`/api/workflows/${workflowId}/execute`, {
        method: 'POST',
        body: { input: input ?? '' },
        workspaceId,
      }),
  });
}

/**
 * A run's stored events.
 *
 * Polled while the run is unfinished so the timeline keeps up without needing
 * a second SSE connection on this page.
 */
export function useRunEventsPolling(runId: string | null, active: boolean) {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: workflowKeys.runEvents(workspaceId, runId ?? ''),
    enabled: Boolean(workspaceId && runId),
    refetchInterval: active ? 1000 : false,
    queryFn: () =>
      apiFetch<{ events: RunEvent[] }>(`/api/runs/${runId}/events`, { workspaceId }),
    select: (data) => data.events,
  });
}
