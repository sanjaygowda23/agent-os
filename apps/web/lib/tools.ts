'use client';

/** React Query hooks for the tool catalogue (roadmap Section 4). */
import type { ToolCatalog, ToolDescriptor } from '@agent-os/tool-sdk';
import type { UpsertAgentToolInput } from '@agent-os/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from './api';
import { agentKeys } from './agents';
import { useWorkspaceStore } from '@/stores/workspace-store';

export const toolKeys = {
  catalog: (ws: string | null) => ['tools', ws] as const,
};

export function useToolCatalog() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);

  return useQuery({
    queryKey: toolKeys.catalog(workspaceId),
    enabled: Boolean(workspaceId),
    // The catalogue only changes when the runtime is redeployed.
    staleTime: 5 * 60 * 1000,
    queryFn: () => apiFetch<ToolCatalog>('/api/tools', { workspaceId }),
    select: (data): ToolDescriptor[] => data.tools,
  });
}

export function useRemoveAgentTool(agentId: string) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (toolName: string) =>
      apiFetch<void>(`/api/agents/${agentId}/tools/${encodeURIComponent(toolName)}`, {
        method: 'DELETE',
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.detail(workspaceId, agentId) });
    },
  });
}

export type { ToolDescriptor, UpsertAgentToolInput };
