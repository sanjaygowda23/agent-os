'use client';

/**
 * The workspace file area: chat attachments, files agents wrote, screenshots.
 *
 * Artifacts are listed separately (lib/operations.ts), with their own rows and
 * metadata, so `artifacts/` is left out here rather than shown twice.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from './api';
import { useWorkspaceStore } from '@/stores/workspace-store';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface WorkspaceFile {
  /** Workspace-relative, the same path the agent's file tools use. */
  path: string;
  bytes: number;
  modifiedAt: string | null;
}

export const fileKeys = {
  all: (ws: string | null) => ['files', ws] as const,
};

export function useWorkspaceFiles() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);

  return useQuery({
    queryKey: fileKeys.all(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () =>
      apiFetch<{ files: WorkspaceFile[]; truncated: boolean }>('/api/files', { workspaceId }),
    select: (data) => ({
      files: data.files.filter((file) => !file.path.toLowerCase().startsWith('artifacts/')),
      truncated: data.truncated,
    }),
  });
}

export function useDeleteWorkspaceFile() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (path: string) =>
      apiFetch<void>(`/api/files?path=${encodeURIComponent(path)}`, {
        method: 'DELETE',
        workspaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: fileKeys.all(workspaceId) });
    },
  });
}

/**
 * A plain navigation, so the session cookie is sent. It cannot carry the
 * workspace header, so the workspace goes in the query, and the API checks
 * membership itself.
 */
export function workspaceFileDownloadUrl(workspaceId: string, path: string): string {
  const query = new URLSearchParams({ workspaceId, path });
  return `${API_URL}/api/files/download?${query}`;
}

/**
 * Files grouped by their top folder, in a stable order.
 *
 * `uploads/` first because it is what a person put there themselves; files at
 * the root go under "Workspace".
 */
export function groupByFolder(
  files: WorkspaceFile[],
): { folder: string; files: WorkspaceFile[] }[] {
  const groups = new Map<string, WorkspaceFile[]>();

  for (const file of files) {
    const slash = file.path.indexOf('/');
    const folder = slash === -1 ? '' : file.path.slice(0, slash);
    groups.set(folder, [...(groups.get(folder) ?? []), file]);
  }

  const rank = (folder: string) => (folder === 'uploads' ? 0 : folder === '' ? 2 : 1);
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([folder, grouped]) => ({ folder, files: grouped }));
}
