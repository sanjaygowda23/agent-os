'use client';

/**
 * React Query hooks for agents, conversations and runs
 * (roadmap Section 8: React Query for server state).
 */
import type {
  Agent,
  AgentTool,
  Conversation,
  CreateAgentInput,
  Message,
  Run,
  RunEvent,
  UpdateAgentInput,
  UpsertAgentToolInput,
} from '@agent-os/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from './api';
import { useWorkspaceStore } from '@/stores/workspace-store';

export interface ModelInfo {
  id: string;
  label: string;
  contextWindow: number;
  supportsTools: boolean;
}

/** Statuses a run can still move out of. */
const ACTIVE_RUN_STATUSES = new Set(['queued', 'running', 'awaiting_approval']);

export const agentKeys = {
  all: (ws: string | null) => ['agents', ws] as const,
  detail: (ws: string | null, id: string) => ['agents', ws, id] as const,
  models: (ws: string | null) => ['models', ws] as const,
  conversations: (ws: string | null, agentId?: string) =>
    ['conversations', ws, agentId ?? 'all'] as const,
  conversation: (ws: string | null, id: string) => ['conversation', ws, id] as const,
  runs: (ws: string | null, agentId?: string) => ['runs', ws, agentId ?? 'all'] as const,
  runEvents: (ws: string | null, runId: string) => ['run-events', ws, runId] as const,
};

function useWorkspaceId(): string | null {
  return useWorkspaceStore((state) => state.activeWorkspaceId);
}

export function useModels() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: agentKeys.models(workspaceId),
    enabled: Boolean(workspaceId),
    staleTime: Infinity,
    queryFn: () =>
      apiFetch<{ defaultModel: string; models: ModelInfo[] }>('/api/models', { workspaceId }),
  });
}

export function useAgents() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: agentKeys.all(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () => apiFetch<{ agents: Agent[] }>('/api/agents', { workspaceId }),
    select: (data) => data.agents,
  });
}

export function useAgent(agentId: string) {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: agentKeys.detail(workspaceId, agentId),
    enabled: Boolean(workspaceId && agentId),
    queryFn: () =>
      apiFetch<{ agent: Agent; tools: AgentTool[] }>(`/api/agents/${agentId}`, { workspaceId }),
  });
}

export function useCreateAgent() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateAgentInput) =>
      apiFetch<{ agent: Agent }>('/api/agents', { method: 'POST', body: input, workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.all(workspaceId) });
    },
  });
}

export function useUpdateAgent(agentId: string) {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: UpdateAgentInput) =>
      apiFetch<{ agent: Agent }>(`/api/agents/${agentId}`, {
        method: 'PATCH',
        body: input,
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.detail(workspaceId, agentId) });
      void queryClient.invalidateQueries({ queryKey: agentKeys.all(workspaceId) });
    },
  });
}

/**
 * Delete an agent.
 *
 * The database cascades: its conversations, runs, tasks and tool policy go
 * with it, so every list that shows any of those is refreshed, not just the
 * agents list.
 */
export function useDeleteAgent() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (agentId: string) =>
      apiFetch<void>(`/api/agents/${agentId}`, { method: 'DELETE', workspaceId }),
    onSuccess: (_data, agentId) => {
      // Not the deleted agent's own detail query: the page showing it is
      // still mounted until the caller navigates away, and refetching would
      // flash a 404 on the way out.
      queryClient.removeQueries({ queryKey: agentKeys.detail(workspaceId, agentId), exact: true });
      for (const key of ['agents', 'conversations', 'runs', 'tasks']) {
        void queryClient.invalidateQueries({
          queryKey: [key, workspaceId],
          predicate: (query) => query.queryKey[2] !== agentId,
        });
      }
    },
  });
}

/** Delete a conversation and its messages. Its runs stay, unlinked. */
export function useDeleteConversation() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (conversationId: string) =>
      apiFetch<void>(`/api/conversations/${conversationId}`, { method: 'DELETE', workspaceId }),
    onSuccess: (_data, conversationId) => {
      // Every agent's list and the all-agents list share this prefix.
      void queryClient.invalidateQueries({ queryKey: ['conversations', workspaceId] });
      queryClient.removeQueries({ queryKey: agentKeys.conversation(workspaceId, conversationId) });
    },
  });
}

export function useUpsertAgentTool(agentId: string) {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: UpsertAgentToolInput) =>
      apiFetch<{ tool: AgentTool }>(`/api/agents/${agentId}/tools`, {
        method: 'PUT',
        body: input,
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.detail(workspaceId, agentId) });
    },
  });
}

export function useConversations(agentId?: string) {
  const workspaceId = useWorkspaceId();
  const query = agentId ? `?agentId=${agentId}` : '';

  return useQuery({
    queryKey: agentKeys.conversations(workspaceId, agentId),
    enabled: Boolean(workspaceId),
    queryFn: () =>
      apiFetch<{ conversations: Conversation[] }>(`/api/conversations${query}`, { workspaceId }),
    select: (data) => data.conversations,
  });
}

export function useConversation(conversationId: string | null) {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: agentKeys.conversation(workspaceId, conversationId ?? ''),
    enabled: Boolean(workspaceId && conversationId),
    queryFn: () =>
      apiFetch<{ conversation: Conversation; messages: Message[] }>(
        `/api/conversations/${conversationId}`,
        { workspaceId },
      ),
  });
}

export function useRuns(agentId?: string) {
  const workspaceId = useWorkspaceId();
  const query = agentId ? `?agentId=${agentId}` : '';

  return useQuery({
    queryKey: agentKeys.runs(workspaceId, agentId),
    enabled: Boolean(workspaceId),
    /**
     * Runs execute in the worker, so this list goes stale on its own: a run
     * started from a chat never appears, and one showing "Running" never
     * turns into "Completed", until the page is reloaded by hand.
     *
     * Two speeds rather than on/off. Stopping when nothing is active looks
     * like the efficient choice and is wrong — a run can be started from
     * another tab, a schedule or the API at any moment, so a list that had
     * nothing in flight would never notice one arriving. Idle polling is
     * therefore slow rather than absent, and `refetchIntervalInBackground`
     * stays off so a tab left open overnight costs nothing.
     */
    refetchInterval: (query) => {
      const rows = query.state.data?.runs;
      const active = rows?.some((run) => ACTIVE_RUN_STATUSES.has(run.status)) ?? false;
      return active ? 3_000 : 15_000;
    },
    queryFn: () => apiFetch<{ runs: Run[] }>(`/api/runs${query}`, { workspaceId }),
    select: (data) => data.runs,
  });
}

export function useRunEvents(runId: string | null) {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: agentKeys.runEvents(workspaceId, runId ?? ''),
    enabled: Boolean(workspaceId && runId),
    queryFn: () => apiFetch<{ events: RunEvent[] }>(`/api/runs/${runId}/events`, { workspaceId }),
    select: (data) => data.events,
  });
}

export function useCancelRun() {
  const workspaceId = useWorkspaceId();

  return useMutation({
    mutationFn: (runId: string) =>
      apiFetch<{ runId: string; cancelling: boolean }>(`/api/runs/${runId}/cancel`, {
        method: 'POST',
        workspaceId,
      }),
  });
}
