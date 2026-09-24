'use client';

/**
 * The tool catalogue (roadmap Section 4, Section 12 sidebar).
 *
 * Read vs. write is shown prominently because Section 7 turns on that
 * distinction: an operator assigning tools to an agent needs to see which ones
 * act on the outside world. Write tools are grouped and tinted for exactly
 * that reason — the dangerous half should not be something you have to hunt
 * for in an alphabetical list.
 */
import { describeMode, isMcpTool } from '@agent-os/tool-sdk';
import { Eye, PencilLine, Search, ShieldAlert, Wrench } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/ui/states';
import { useToolCatalog } from '@/lib/tools';

export default function ToolsPage() {
  const { data: tools, isLoading, isError, error } = useToolCatalog();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const all = tools ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return all;
    return all.filter(
      (tool) =>
        tool.name.toLowerCase().includes(needle) || tool.description.toLowerCase().includes(needle),
    );
  }, [tools, query]);

  const writeCount = (tools ?? []).filter(
    (tool) => tool.defaultPermissions.mode === 'write',
  ).length;
  const mcpCount = (tools ?? []).filter((tool) => isMcpTool(tool)).length;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow="Build"
        title="Tools"
        description="Every tool available to this workspace — the runtime's own, plus whatever your MCP servers currently offer. Assign them to an agent from its Tools tab."
      />

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Available" value={tools?.length ?? 0} />
        <Stat label="Write access" value={writeCount} hint="acts on the outside world" />
        <Stat label="From MCP" value={mcpCount} hint="discovered at run time" />
      </div>

      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search tools"
          aria-label="Search tools"
          className="pl-10"
        />
      </div>

      {isError ? (
        <ErrorState error={error} />
      ) : isLoading ? (
        <ListSkeleton rows={4} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Wrench}
          title={query ? 'No tools match that' : 'No tools available'}
          description={
            query
              ? 'Try a shorter search, or clear it to see everything.'
              : 'The agent runtime reports the tools it can offer. If this is empty, it may not be reachable.'
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((tool, index) => {
            const isWrite = tool.defaultPermissions.mode === 'write';

            return (
              <Card
                key={tool.name}
                variant="interactive"
                className="animate-in-up"
                style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={
                          isWrite
                            ? 'grid size-8 shrink-0 place-items-center rounded-lg border border-warning/25 bg-warning-subtle text-warning'
                            : 'grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted text-muted-foreground'
                        }
                      >
                        {isWrite ? (
                          <PencilLine className="size-4" aria-hidden />
                        ) : (
                          <Eye className="size-4" aria-hidden />
                        )}
                      </span>
                      <div className="min-w-0">
                        <CardTitle className="truncate font-mono">{tool.name}</CardTitle>
                        {isMcpTool(tool) ? (
                          <Badge tone="info" size="sm" className="mt-1">
                            MCP · {tool.serverName ?? tool.serverSlug}
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    <Badge tone={isWrite ? 'warning' : 'neutral'} className="shrink-0">
                      {describeMode(tool.defaultPermissions.mode)}
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="space-y-2.5">
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {tool.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span className="tabular">Timeout {tool.defaultTimeoutMs}ms</span>
                    <span className="text-muted-foreground/40" aria-hidden>
                      ·
                    </span>
                    <span className="tabular">
                      up to {tool.defaultRetryPolicy.maxAttempts} attempt
                      {tool.defaultRetryPolicy.maxAttempts === 1 ? '' : 's'}
                    </span>
                    {tool.defaultPermissions.requiresApproval ? (
                      <Badge tone="warning" size="sm" className="ml-0.5">
                        <ShieldAlert className="size-3" aria-hidden />
                        Needs approval
                      </Badge>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
