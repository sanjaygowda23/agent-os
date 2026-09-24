'use client';

/** React Query hooks for MCP servers (roadmap Section 3, Phase 3). */
import type {
  CreateIntegrationInput,
  Integration,
  McpDiscoveryResult,
  UpdateIntegrationInput,
} from '@agent-os/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from './api';
import { toolKeys } from './tools';
import { useWorkspaceStore } from '@/stores/workspace-store';

export const integrationKeys = {
  all: (ws: string | null) => ['integrations', ws] as const,
};

function useWorkspaceId(): string | null {
  return useWorkspaceStore((state) => state.activeWorkspaceId);
}

export function useIntegrations() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: integrationKeys.all(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () =>
      apiFetch<{ integrations: Integration[] }>('/api/integrations', { workspaceId }),
    select: (data) => data.integrations,
  });
}

export function useCreateIntegration() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateIntegrationInput) =>
      apiFetch<{ integration: Integration }>('/api/integrations', {
        method: 'POST',
        body: input,
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: integrationKeys.all(workspaceId) });
      // A new server changes which tools exist.
      void queryClient.invalidateQueries({ queryKey: toolKeys.catalog(workspaceId) });
    },
  });
}

export function useUpdateIntegration() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, ...input }: UpdateIntegrationInput & { id: string }) =>
      apiFetch<{ integration: Integration }>(`/api/integrations/${id}`, {
        method: 'PATCH',
        body: input,
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: integrationKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: toolKeys.catalog(workspaceId) });
    },
  });
}

export function useDeleteIntegration() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/api/integrations/${id}`, { method: 'DELETE', workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: integrationKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: toolKeys.catalog(workspaceId) });
    },
  });
}

/** Connect and list what the server currently offers. */
export function useTestIntegration() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ result: McpDiscoveryResult }>(`/api/integrations/${id}/test`, {
        method: 'POST',
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: integrationKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: toolKeys.catalog(workspaceId) });
    },
  });
}
