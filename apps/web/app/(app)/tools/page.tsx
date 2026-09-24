'use client';

/**
 * The tool catalogue (roadmap Section 4, Section 12 sidebar).
 *
 * Read vs. write is shown prominently because Section 7 turns on that
 * distinction: an operator assigning tools to an agent needs to see which ones
 * act on the outside world.
 */
import { describeMode, isMcpTool } from '@agent-os/tool-sdk';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useToolCatalog } from '@/lib/tools';

export default function ToolsPage() {
  const { data: tools, isLoading, isError, error } = useToolCatalog();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tools</h1>
        <p className="text-sm text-muted-foreground">
          Every tool available to this workspace — the runtime&apos;s own, plus whatever your MCP
          servers currently offer. Assign them to an agent from its Tools tab.
        </p>
      </div>

      {isError ? (
        <p className="text-sm text-destructive">{(error as Error).message}</p>
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="space-y-3">
          {tools?.map((tool) => (
            <Card key={tool.name}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <CardTitle className="truncate font-mono text-sm">{tool.name}</CardTitle>
                    {isMcpTool(tool) ? (
                      <span className="shrink-0 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-900 dark:bg-blue-950 dark:text-blue-200">
                        MCP · {tool.serverName ?? tool.serverSlug}
                      </span>
                    ) : null}
                  </div>
                  <span
                    className={`rounded px-2 py-1 text-xs ${
                      tool.defaultPermissions.mode === 'write'
                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {describeMode(tool.defaultPermissions.mode)}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-sm text-muted-foreground">{tool.description}</p>
                <p className="text-xs text-muted-foreground">
                  Default timeout {tool.defaultTimeoutMs}ms · up to{' '}
                  {tool.defaultRetryPolicy.maxAttempts} attempt
                  {tool.defaultRetryPolicy.maxAttempts === 1 ? '' : 's'}
                  {tool.defaultPermissions.requiresApproval ? ' · needs approval' : ''}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
