'use client';

/**
 * Artifacts (roadmap Section 10: `artifacts`; Section 3 Phase 7: "Artifacts
 * such as reports, CSVs and PDFs"; Section 12 sidebar: Files).
 *
 * This is where the Section 11 demo ends: the PDF the run generated.
 */
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { artifactDownloadUrl, useArtifacts } from '@/lib/operations';

const KIND_STYLES: Record<string, string> = {
  pdf: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  csv: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  report: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  screenshot: 'bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function FilesPage() {
  const { data: artifacts, isLoading } = useArtifacts();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Files</h1>
        <p className="text-sm text-muted-foreground">
          Reports, spreadsheets and documents your agents produced.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Artifacts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !artifacts || artifacts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing yet. An agent with the <code>create_artifact</code> tool can save reports,
              CSVs and PDFs here.
            </p>
          ) : (
            artifacts.map((artifact) => (
              <div
                key={artifact.id}
                className="flex items-center justify-between gap-3 rounded-md border px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-medium">{artifact.name}</p>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                        KIND_STYLES[artifact.kind] ?? 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {artifact.kind}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatBytes(artifact.byteSize)} ·{' '}
                    {new Date(artifact.createdAt).toLocaleString()}
                  </p>
                </div>

                <Button variant="outline" size="sm" asChild>
                  {/* A plain navigation, so the session cookie is sent. */}
                  <a href={artifactDownloadUrl(artifact.id)} download>
                    Download
                  </a>
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
