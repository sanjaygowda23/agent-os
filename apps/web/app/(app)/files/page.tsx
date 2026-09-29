'use client';

/**
 * Artifacts (roadmap Section 10: `artifacts`; Section 3 Phase 7: "Artifacts
 * such as reports, CSVs and PDFs"; Section 12 sidebar: Files).
 *
 * This is where the Section 11 demo ends: the PDF the run generated.
 */
import { Download, FileImage, FileSpreadsheet, FileText, FolderOpen } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { ConfirmDelete } from '@/components/confirm-delete';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ListSkeleton } from '@/components/ui/states';
import { artifactDownloadUrl, useArtifacts, useDeleteArtifact } from '@/lib/operations';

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
    </div>
  );
}
