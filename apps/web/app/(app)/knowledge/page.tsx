'use client';

/**
 * Knowledge base (roadmap Section 12 sidebar; Section 3 Phase 4).
 *
 * Upload a document and it is extracted, chunked, embedded and stored in
 * pgvector. Agents reach it through the `knowledge_search` tool.
 */
import { Database, FileText, Plus, Trash2, UploadCloud } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';

import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/ui/states';
import {
  useDeleteDocument,
  useDocuments,
  useKnowledgeStats,
  useUploadDocument,
} from '@/lib/knowledge';
import { cn } from '@/lib/utils';
import { toast } from '@/stores/toast-store';
import { useWorkspaceStore } from '@/stores/workspace-store';

const ACCEPTED = '.pdf,.docx,.txt,.md,.markdown,.csv';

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
    if (!file) return;
    upload.mutate(file, {
      onSuccess: ({ document }) =>
        toast.success('Uploaded', `${document.title} is being extracted and embedded.`),
      onError: (error) => toast.error('Upload failed', (error as Error).message),
    });
  };

  /**
   * Deleting a document loses its chunks and embeddings, and there is no
   * confirm dialog. The delete is therefore deferred behind an undo window
   * rather than fired immediately — cheaper for the user than a modal they
   * would click through anyway, and it needs no soft-delete column.
   */
  const remove_ = (id: string, title: string) =>
    toast.undoable(`Deleted ${title}`, () =>
      remove.mutate(id, {
        onError: (error) => toast.error('Could not delete', (error as Error).message),
      }),
    );

  if (!workspaceId) {
    return (
      <div className="mx-auto max-w-4xl">
        <EmptyState
          icon={Database}
          title="Select a workspace first"
          description="Knowledge is indexed per workspace, and never crosses between them."
          action={
            <Button asChild>
              <Link href="/workspaces">
                <Plus />
                Create a workspace
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow="Build"
        title="Knowledge"
        description="Documents your agents can search. Each one is extracted, chunked and embedded into pgvector on upload."
      />

      {stats ? (
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Documents" value={stats.documents} hint={`${stats.ready} indexed`} />
          <Stat label="Chunks" value={stats.chunks.toLocaleString()} hint="searchable passages" />
          <Stat label="Memories" value={stats.memories} hint="learned from runs" />
        </div>
      ) : null}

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
            className={cn(
              'flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-all duration-200 ease-out',
              dragging
                ? 'scale-[1.01] border-primary bg-primary-subtle'
                : 'border-border bg-surface/60 hover:border-border-strong',
            )}
          >
            <span
              className={cn(
                'grid size-12 place-items-center rounded-xl border bg-card shadow-subtle transition-all duration-200 ease-out',
                dragging ? 'border-primary/30 text-primary' : 'border-border text-muted-foreground',
                upload.isPending && 'animate-pulse',
              )}
            >
              <UploadCloud className="size-5" aria-hidden />
            </span>

            <div>
              <p className="text-sm font-medium">
                {upload.isPending
                  ? 'Extracting, chunking and embedding…'
                  : dragging
                    ? 'Drop to upload'
                    : 'Drop a file here'}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                or choose one from your computer
              </p>
            </div>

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
              loading={upload.isPending}
              onClick={() => inputRef.current?.click()}
            >
              Choose a file
            </Button>
          </div>

          {upload.isError ? <ErrorState error={upload.error} className="mt-3" /> : null}
        </CardContent>
      </Card>

      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : !documents || documents.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="Nothing uploaded yet"
          description={
            <>
              Agents with the <code className="font-mono text-foreground">knowledge_search</code>{' '}
              tool will search whatever you add here.
            </>
          }
        />
      ) : (
        <ul className="space-y-2.5">
          {documents.map((document, index) => (
            <li
              key={document.id}
              className="animate-in-up flex items-start gap-3.5 rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated"
              style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
            >
              <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                <FileText className="size-4" aria-hidden />
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-medium">{document.title}</p>
                  <StatusBadge status={document.status} size="sm" />
                </div>
                <p className="tabular mt-0.5 text-xs text-muted-foreground">
                  {document.sourceType}
                  <span className="mx-1.5 text-muted-foreground/40" aria-hidden>
                    ·
                  </span>
                  {formatBytes(document.byteSize)}
                  {document.status === 'ready' ? (
                    <>
                      <span className="mx-1.5 text-muted-foreground/40" aria-hidden>
                        ·
                      </span>
                      {document.chunkCount} chunk{document.chunkCount === 1 ? '' : 's'}
                    </>
                  ) : null}
                </p>
                {document.error ? (
                  <p className="mt-1.5 text-xs text-destructive">{document.error}</p>
                ) : null}
              </div>

              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${document.title}`}
                className="shrink-0 hover:bg-destructive-subtle hover:text-destructive"
                onClick={() => remove_(document.id, document.title)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
