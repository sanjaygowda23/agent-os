'use client';

/**
 * Knowledge base (roadmap Section 12 sidebar; Section 3 Phase 4).
 *
 * Upload a document and it is extracted, chunked, embedded and stored in
 * pgvector. Agents reach it through the `knowledge_search` tool.
 */
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  useDeleteDocument,
  useDocuments,
  useKnowledgeStats,
  useUploadDocument,
} from '@/lib/knowledge';
import { useWorkspaceStore } from '@/stores/workspace-store';

const ACCEPTED = '.pdf,.docx,.txt,.md,.markdown,.csv';

const STATUS_STYLES: Record<string, string> = {
  ready: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  failed: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  processing: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  pending: 'bg-muted text-muted-foreground',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function KnowledgePage() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const { data: documents, isLoading } = useDocuments();
  const { data: stats } = useKnowledgeStats();
  const upload = useUploadDocument();
  const remove = useDeleteDocument();

  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const send = (file: File | undefined) => {
    if (file) upload.mutate(file);
  };

  if (!workspaceId) {
    return <p className="text-sm text-muted-foreground">Select a workspace first.</p>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Knowledge</h1>
        <p className="text-sm text-muted-foreground">
          {stats
            ? `${stats.ready} of ${stats.documents} document${
                stats.documents === 1 ? '' : 's'
              } indexed · ${stats.chunks.toLocaleString()} chunks · ${stats.memories} memories`
            : 'Documents your agents can search.'}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Upload</CardTitle>
          <CardDescription>PDF, DOCX, TXT, Markdown or CSV, up to 20 MB.</CardDescription>
        </CardHeader>
        <CardContent>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              send(event.dataTransfer.files[0]);
            }}
            className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
              dragging ? 'border-primary bg-accent' : 'border-input'
            }`}
          >
            <p className="text-sm text-muted-foreground">
              {upload.isPending ? 'Extracting, chunking and embedding…' : 'Drop a file here'}
            </p>

            <input
              ref={inputRef}
              type="file"
              accept={ACCEPTED}
              className="hidden"
              onChange={(event) => {
                send(event.target.files?.[0]);
                event.target.value = '';
              }}
            />

            <Button
              variant="outline"
              size="sm"
              disabled={upload.isPending}
              onClick={() => inputRef.current?.click()}
            >
              Choose a file
            </Button>
          </div>

          {upload.isError ? (
            <p className="mt-3 text-sm text-destructive">{(upload.error as Error).message}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Documents</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !documents || documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing uploaded yet. Agents with the <code>knowledge_search</code> tool will search
              whatever you add here.
            </p>
          ) : (
            documents.map((document) => (
              <div
                key={document.id}
                className="flex items-start justify-between gap-3 rounded-md border px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-medium">{document.title}</p>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                        STATUS_STYLES[document.status] ?? 'bg-muted'
                      }`}
                    >
                      {document.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {document.sourceType} · {formatBytes(document.byteSize)}
                    {document.status === 'ready'
                      ? ` · ${document.chunkCount} chunk${document.chunkCount === 1 ? '' : 's'}`
                      : ''}
                  </p>
                  {document.error ? (
                    <p className="mt-1 text-xs text-destructive">{document.error}</p>
                  ) : null}
                </div>

                <Button variant="ghost" size="sm" onClick={() => remove.mutate(document.id)}>
                  Delete
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
