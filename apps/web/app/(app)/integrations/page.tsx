'use client';

/**
 * MCP servers (roadmap Section 12 sidebar; Section 3 Phase 3: "Configurable
 * MCP servers", "Example integrations such as GitHub, filesystem or
 * PostgreSQL").
 *
 * Their tools are discovered live, so nothing here lists tools — the count
 * comes from the last connection, and the Tools page shows what is currently
 * on offer.
 */
import type { McpTransport } from '@agent-os/types';
import { useState } from 'react';

import { statusTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/states';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useCreateIntegration,
  useDeleteIntegration,
  useIntegrations,
  useTestIntegration,
  useUpdateIntegration,
} from '@/lib/integrations';

/** Section 3 Phase 3 names GitHub, filesystem and PostgreSQL as examples. */
const EXAMPLES: {
  label: string;
  slug: string;
  transport: McpTransport;
  config: Record<string, unknown>;
}[] = [
  {
    label: 'Filesystem',
    slug: 'filesystem',
    transport: 'stdio',
    config: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp/agent-os'],
      env: {},
    },
  },
  {
    label: 'GitHub',
    slug: 'github',
    transport: 'stdio',
    config: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: '' },
    },
  },
  {
    label: 'PostgreSQL',
    slug: 'postgres',
    transport: 'stdio',
    config: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-postgres', 'postgresql://localhost/mydb'],
      env: {},
    },
  },
];

export default function IntegrationsPage() {
  const { data: integrations, isLoading } = useIntegrations();
  const create = useCreateIntegration();
  const update = useUpdateIntegration();
  const remove = useDeleteIntegration();
  const test = useTestIntegration();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [transport, setTransport] = useState<McpTransport>('stdio');
  const [config, setConfig] = useState(
    JSON.stringify({ command: 'npx', args: [], env: {} }, null, 2),
  );
  const [configError, setConfigError] = useState<string | null>(null);

  const applyExample = (example: (typeof EXAMPLES)[number]) => {
    setName(example.label);
    setSlug(example.slug);
    setTransport(example.transport);
    setConfig(JSON.stringify(example.config, null, 2));
    setConfigError(null);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setConfigError(null);

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(config);
    } catch {
      setConfigError('Config must be valid JSON.');
      return;
    }

    create.mutate(
      { name: name.trim(), slug: slug.trim(), transport, config: parsed, enabled: true },
      {
        onSuccess: () => {
          setName('');
          setSlug('');
        },
      },
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Build"
        title="Integrations"
        description="MCP servers. Their tools are discovered when an agent runs, so a server that changes what it offers is picked up automatically."
      />

      <Card>
        <CardHeader>
          <CardTitle>Add an MCP server</CardTitle>
          <CardDescription>
            A stdio server runs a command on the agent runtime host. Only add servers you trust.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <Button
                key={example.slug}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applyExample(example)}
              >
                {example.label}
              </Button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2">
                <Label htmlFor="integration-name">Name</Label>
                <Input
                  id="integration-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="GitHub"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="integration-slug">Slug</Label>
                <Input
                  id="integration-slug"
                  value={slug}
                  onChange={(event) => setSlug(event.target.value)}
                  placeholder="github"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="integration-transport">Transport</Label>
                <Select
                  id="integration-transport"
                  value={transport}
                  onChange={(event) => setTransport(event.target.value as McpTransport)}
                >
                  <option value="stdio">stdio</option>
                  <option value="sse">sse</option>
                  <option value="http">http</option>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="integration-config">Config (JSON)</Label>
              <Textarea
                id="integration-config"
                rows={8}
                value={config}
                onChange={(event) => setConfig(event.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
              />
              <p className="text-xs text-muted-foreground">
                {transport === 'stdio'
                  ? 'Needs `command`; `args` and `env` are optional.'
                  : 'Needs `url`; `headers` is optional.'}{' '}
                Values in <code>env</code> and <code>headers</code> are never shown again after
                saving.
              </p>
            </div>

            {configError ? <p className="text-sm text-destructive">{configError}</p> : null}
            {create.isError ? (
              <p className="text-sm text-destructive">{(create.error as Error).message}</p>
            ) : null}

            <Button type="submit" disabled={create.isPending || !name.trim() || !slug.trim()}>
              {create.isPending ? 'Adding…' : 'Add server'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Configured servers</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <ListSkeleton rows={2} />
          ) : !integrations || integrations.length === 0 ? (
            <p className="text-sm text-muted-foreground">No MCP servers configured.</p>
          ) : (
            integrations.map((integration) => (
              <div
                key={integration.id}
                className="rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium">{integration.name}</p>
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                        {integration.slug}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          statusTone(integration.status) === 'success'
                            ? 'border border-success/20 bg-success-subtle text-success'
                            : statusTone(integration.status) === 'danger'
                              ? 'border border-destructive/20 bg-destructive-subtle text-destructive'
                              : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {integration.status}
                      </span>
                      {!integration.enabled ? (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">disabled</span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {integration.transport}
                      {integration.status === 'connected'
                        ? ` · ${integration.toolCount} tool${
                            integration.toolCount === 1 ? '' : 's'
                          } at last check`
                        : ''}
                    </p>
                    {integration.lastError ? (
                      <p className="mt-1 text-xs text-destructive">{integration.lastError}</p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={test.isPending}
                      onClick={() => test.mutate(integration.id)}
                    >
                      {test.isPending ? 'Testing…' : 'Test'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        update.mutate({ id: integration.id, enabled: !integration.enabled })
                      }
                    >
                      {integration.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => remove.mutate(integration.id)}>
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
