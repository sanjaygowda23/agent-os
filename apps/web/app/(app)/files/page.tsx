'use client';

/**
 * Artifacts (roadmap Section 10: `artifacts`; Section 3 Phase 7: "Artifacts
 * such as reports, CSVs and PDFs"; Section 12 sidebar: Files).
 *
 * This is where the Section 11 demo ends: the PDF the run generated.
 *
 * Below the artifacts, everything else in the workspace file area: chat
 * attachments, files agents wrote with file_write, browser screenshots. The
 * agent could always reach those; now the person who owns them can too.
 */
import { Download, File, FileImage, FileSpreadsheet, FileText, FolderOpen } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { ConfirmDelete } from '@/components/confirm-delete';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/ui/states';
import {
  groupByFolder,
  useDeleteWorkspaceFile,
  useWorkspaceFiles,
  workspaceFileDownloadUrl,
} from '@/lib/files';
import { artifactDownloadUrl, useArtifacts, useDeleteArtifact } from '@/lib/operations';
import { useWorkspaceStore } from '@/stores/workspace-store';

const KINDS: Record<string, { icon: LucideIcon; tone: BadgeProps['tone'] }> = {
  pdf: { icon: FileText, tone: 'danger' },
  csv: { icon: FileSpreadsheet, tone: 'success' },
  report: { icon: FileText, tone: 'info' },
  screenshot: { icon: FileImage, tone: 'brand' },
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function FilesPage() {
  const { data: artifacts, isLoading } = useArtifacts();
  const remove = useDeleteArtifact();

  const totalBytes = (artifacts ?? []).reduce((sum, artifact) => sum + artifact.byteSize, 0);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow="Workspace"
        title="Files"
        description="Reports, spreadsheets and documents your agents produced."
        actions={
          artifacts && artifacts.length > 0 ? (
            <Badge tone="neutral">
              {artifacts.length} file{artifacts.length === 1 ? '' : 's'} · {formatBytes(totalBytes)}
            </Badge>
          ) : null
        }
      />

      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : !artifacts || artifacts.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title="Nothing here yet"
          description={
            <>
              An agent with the <code className="font-mono text-foreground">create_artifact</code>{' '}
              tool can save reports, CSVs and PDFs here.
            </>
          }
        />
      ) : (
        <ul className="space-y-2.5">
          {artifacts.map((artifact, index) => {
            const kind = KINDS[artifact.kind] ?? { icon: FileText, tone: 'neutral' as const };
            const Icon = kind.icon;

            return (
              <li
                key={artifact.id}
                className="animate-in-up flex items-center gap-3.5 rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated"
                style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <Icon className="size-[18px]" aria-hidden />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-medium">{artifact.name}</p>
                    <Badge tone={kind.tone} size="sm" className="shrink-0 uppercase">
                      {artifact.kind}
                    </Badge>
                  </div>
                  <p className="tabular mt-0.5 text-xs text-muted-foreground">
                    {formatBytes(artifact.byteSize)}
                    <span className="mx-1.5 text-muted-foreground/40" aria-hidden>
                      ·
                    </span>
                    {new Date(artifact.createdAt).toLocaleString()}
                  </p>
                </div>

                <Button variant="outline" size="sm" asChild>
                  {/* A plain navigation, so the session cookie is sent. */}
                  <a href={artifactDownloadUrl(artifact.id)} download>
                    <Download />
                    Download
                  </a>
                </Button>
                <ConfirmDelete
                  question="Delete this file?"
                  pending={remove.isPending && remove.variables === artifact.id}
                  onConfirm={() => remove.mutate(artifact.id)}
                />
              </li>
            );
          })}
        </ul>
      )}

      <OtherFiles />
    </div>
  );
}

/** Folder names as a person would say them. */
const FOLDER_LABELS: Record<string, string> = {
  '': 'Workspace',
  uploads: 'Chat attachments',
  screenshots: 'Screenshots',
};

function OtherFiles() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const { data, isLoading, isError, error } = useWorkspaceFiles();
  const remove = useDeleteWorkspaceFile();

  if (!workspaceId) return null;

  const groups = data ? groupByFolder(data.files) : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Other files</CardTitle>
        <CardDescription>
          Files you attached in chat, and files agents wrote with{' '}
          <code className="font-mono text-foreground">file_write</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {isError ? (
          <ErrorState error={error} />
        ) : isLoading ? (
          <ListSkeleton rows={2} />
        ) : groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing yet. Attach a file in a chat, or ask an agent to write one, and it appears here.
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.folder} className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                {FOLDER_LABELS[group.folder] ?? `${group.folder}/`}
                <span className="tabular ml-1.5 text-muted-foreground/70">
                  {group.files.length}
                </span>
              </h3>
              <ul className="space-y-2">
                {group.files.map((file) => {
                  // The folder is the heading; the row shows the rest.
                  const name = group.folder ? file.path.slice(group.folder.length + 1) : file.path;
                  return (
                    <li
                      key={file.path}
                      className="flex items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-2.5"
                    >
                      <File className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium" title={file.path}>
                          {name}
                        </p>
                        <p className="tabular text-xs text-muted-foreground">
                          {formatBytes(file.bytes)}
                          {file.modifiedAt ? (
                            <>
                              <span className="mx-1.5 text-muted-foreground/40" aria-hidden>
                                ·
                              </span>
                              {new Date(file.modifiedAt).toLocaleString()}
                            </>
                          ) : null}
                        </p>
                      </div>
                      <Button variant="outline" size="sm" asChild>
                        <a href={workspaceFileDownloadUrl(workspaceId, file.path)} download>
                          <Download />
                          Download
                        </a>
                      </Button>
                      <ConfirmDelete
                        question="Delete this file?"
                        pending={remove.isPending && remove.variables === file.path}
                        onConfirm={() => remove.mutate(file.path)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}

        {data?.truncated ? (
          <p className="text-xs text-muted-foreground">
            Showing the first 1,000 files. The rest are still in storage.
          </p>
        ) : null}
        {remove.isError ? (
          <p className="text-sm text-destructive">{(remove.error as Error).message}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
