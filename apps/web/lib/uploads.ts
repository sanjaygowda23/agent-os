/**
 * Attaching a file to a chat.
 *
 * The file goes into the workspace's file area, where the agent's `file_read`
 * and `data_process` tools already look. Distinct from
 * `useUploadDocument` in lib/knowledge.ts, which chunks and embeds a file for
 * semantic retrieval across every run — this just puts it somewhere the agent
 * can open it now.
 */
import { WORKSPACE_HEADER } from '@agent-os/types';
import { useMutation } from '@tanstack/react-query';

import { ApiRequestError } from '@/lib/api';
import { useWorkspaceStore } from '@/stores/workspace-store';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface Upload {
  /** Workspace-relative path, e.g. `uploads/report.csv`. What the agent opens. */
  path: string;
  name: string;
  bytes: number;
  mimeType: string;
}

/**
 * Upload one file.
 *
 * Uses fetch directly rather than apiFetch: the body is FormData, and setting
 * a content-type header by hand would strip the multipart boundary.
 */
export function useUploadAttachment() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);

  return useMutation({
    mutationFn: async (file: File): Promise<Upload> => {
      const body = new FormData();
      body.append('file', file);

      const response = await fetch(`${API_URL}/api/uploads`, {
        method: 'POST',
        credentials: 'include',
        headers: workspaceId ? { [WORKSPACE_HEADER]: workspaceId } : undefined,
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

      return (payload as { upload: Upload }).upload;
    },
  });
}

/** Bytes, rounded the way a file manager would show them. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The line appended to a message so the agent knows what was attached.
 *
 * The path is the whole point: the agent has file tools and a sandbox, so
 * naming the file where it actually is turns an attachment into something it
 * can act on without any new tool, protocol or prompt scaffolding. Written as
 * an instruction rather than metadata because that is what the model reads.
 */
export function attachmentNote(uploads: Upload[]): string {
  if (uploads.length === 0) return '';

  const lines = uploads.map(
    (upload) => `- ${upload.path} (${upload.mimeType}, ${formatBytes(upload.bytes)})`,
  );

  return [
    uploads.length === 1
      ? 'Attached file, in this workspace’s file area:'
      : 'Attached files, in this workspace’s file area:',
    ...lines,
    'Use file_read to open them (or data_process for CSV and JSON).',
  ].join('\n');
}
