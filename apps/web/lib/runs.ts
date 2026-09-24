'use client';

/**
 * A single run and its events (roadmap Section 12).
 *
 * Kept apart from `lib/agents.ts` because these are about *one* run's
 * timeline, which is polled while it is live and then left alone.
 */
import type { Run, RunEvent } from '@agent-os/types';
import { useQuery } from '@tanstack/react-query';

import { apiFetch } from './api';
import { useWorkspaceStore } from '@/stores/workspace-store';

export const runKeys = {
  one: (ws: string | null, id: string) => ['run', ws, id] as const,
  events: (ws: string | null, id: string) => ['run-events', ws, id] as const,
};

function useWorkspaceId(): string | null {
  return useWorkspaceStore((state) => state.activeWorkspaceId);
}

export function useRun(runId: string) {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: runKeys.one(workspaceId, runId),
    enabled: Boolean(workspaceId && runId),
    // A run's status changes underneath us while it executes in the worker.
    refetchInterval: (query) => {
      const run = query.state.data?.run;
      if (!run) return 2000;
      return ['completed', 'failed', 'cancelled'].includes(run.status) ? false : 2000;
    },
    queryFn: () => apiFetch<{ run: Run }>(`/api/runs/${runId}`, { workspaceId }),
    select: (data) => data.run,
  });
}

/**
 * The run's stored events.
 *
 * Polling rather than SSE: this page may be opened long after the run
 * finished, and the events are durable either way. `active` stops the poll
 * once there is nothing left to arrive.
 */
export function useRunEventsLive(runId: string, active: boolean) {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: runKeys.events(workspaceId, runId),
    enabled: Boolean(workspaceId && runId),
    refetchInterval: active ? 1000 : false,
    queryFn: () => apiFetch<{ events: RunEvent[] }>(`/api/runs/${runId}/events`, { workspaceId }),
    select: (data) => data.events,
  });
}
