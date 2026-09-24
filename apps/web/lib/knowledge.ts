'use client';

/** React Query hooks for documents and memories (roadmap Section 3, Phase 4). */
import type { Document, Memory } from '@agent-os/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch, ApiRequestError } from './api';
import { useWorkspaceStore } from '@/stores/workspace-store';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface DocumentChunk {
  id: string;
  ordinal: number;
  content: string;
  tokenEstimate: number;
}

export interface KnowledgeStats {
  documents: number;
  ready: number;
  chunks: number;
  memories: number;
}

export const knowledgeKeys = {
  documents: (ws: string | null) => ['documents', ws] as const,
  document: (ws: string | null, id: string) => ['document', ws, id] as const,
  memories: (ws: string | null, agentId?: string) => ['memories', ws, agentId ?? 'all'] as const,
  stats: (ws: string | null) => ['knowledge-stats', ws] as const,
};

function useWorkspaceId(): string | null {
  return useWorkspaceStore((state) => state.activeWorkspaceId);
}

export function useDocuments() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: knowledgeKeys.documents(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () => apiFetch<{ documents: Document[] }>('/api/documents', { workspaceId }),
    select: (data) => data.documents,
  });
}

export function useKnowledgeStats() {
  const workspaceId = useWorkspaceId();

  return useQuery({
    queryKey: knowledgeKeys.stats(workspaceId),
    enabled: Boolean(workspaceId),
    queryFn: () => apiFetch<KnowledgeStats>('/api/knowledge/stats', { workspaceId }),
  });
}

/**
 * Upload a document.
 *
 * Uses fetch directly rather than apiFetch: the body is FormData, and setting
 * a content-type header by hand would strip the multipart boundary.
 */
export function useUploadDocument() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (file: File) => {
      const body = new FormData();
      body.append('file', file);

      const response = await fetch(`${API_URL}/api/documents`, {
        method: 'POST',
        credentials: 'include',
        headers: workspaceId ? { 'x-workspace-id': workspaceId } : undefined,
        body,
      });

      const text = await response.text();
      const payload = text ? JSON.parse(text) : undefined;

      if (!response.ok) {
        throw new ApiRequestError(
          response.status,
          payload?.error?.code ?? 'upload_failed',
          payload?.error?.message ?? 'Upload failed.',
        );
      }

      return payload as { document: Document };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.documents(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.stats(workspaceId) });
    },
  });
}

export function useDeleteDocument() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (documentId: string) =>
      apiFetch<void>(`/api/documents/${documentId}`, { method: 'DELETE', workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.documents(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.stats(workspaceId) });
    },
  });
}

export function useMemories(agentId?: string) {
  const workspaceId = useWorkspaceId();
  const query = agentId ? `?agentId=${agentId}` : '';

  return useQuery({
    queryKey: knowledgeKeys.memories(workspaceId, agentId),
    enabled: Boolean(workspaceId),
    queryFn: () => apiFetch<{ memories: Memory[] }>(`/api/memories${query}`, { workspaceId }),
    select: (data) => data.memories,
  });
}

export function useDeleteMemory(agentId?: string) {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (memoryId: string) =>
      apiFetch<void>(`/api/memories/${memoryId}`, { method: 'DELETE', workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.memories(workspaceId, agentId) });
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.stats(workspaceId) });
    },
  });
}
