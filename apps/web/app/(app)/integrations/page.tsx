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

/**
 * Starting points for the config box.
 *
 * Section 3 Phase 3 names GitHub, filesystem and PostgreSQL. Composio is
 * here because it is a hosted MCP endpoint that fronts hundreds of SaaS
 * tools, and getting its URL and header shape right by hand is the fiddly
 * part — there is no Composio-specific code anywhere, it is an `http` MCP
 * server like any other.
 */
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
    label: 'GitHub (local)',
    slug: 'github',
    transport: 'stdio',
    config: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: '' },
    },
  },
  {
    // GitHub's own hosted server. It speaks Streamable HTTP, so `http`; there
    // is no SSE endpoint, which is why picking `sse` for GitHub never works.
    label: 'GitHub (hosted)',
    slug: 'github',
    transport: 'http',
    config: {
      url: 'https://api.githubcopilot.com/mcp/',
      // A personal access token, with the scopes the agent should have.
      headers: { Authorization: 'Bearer YOUR_GITHUB_TOKEN' },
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
  {
    label: 'Composio',
    slug: 'composio',
    transport: 'http',
    config: {
      // `pnpm composio` prints this filled in, server id and all. By hand:
      // create an MCP server in the Composio dashboard and copy its URL.
      // `user_id` is whichever identifier you connected the accounts under.
      url: 'https://backend.composio.dev/v3.1/mcp/YOUR_SERVER_ID?user_id=default',
      // Composio requires this on every request; paste your Composio API key.
      headers: { 'x-api-key': '' },
    },
  },
];

/** What an empty config looks like for each family of transport. */
const STARTER_CONFIG: Record<'stdio' | 'url', Record<string, unknown>> = {
  stdio: { command: 'npx', args: [], env: {} },
  url: { url: 'https://', headers: {} },
};

const familyOf = (transport: McpTransport) => (transport === 'stdio' ? 'stdio' : 'url');

/**
 * The config to show after the transport changes.
 *
 * stdio and the URL transports take different shapes, so a stdio config left
 * in place under `http` can never be saved - and the only symptom used to be
 * "Invalid integration payload". Swapping it for the right skeleton makes the
 * required field obvious. A config already in the right shape, or one that is
 * not valid JSON yet, is the user's work in progress and is left alone;
 * sse <-> http share a shape, so switching between them keeps the URL.
 */
function configForTransport(current: string, next: McpTransport): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(current);
  } catch {
    return current;
  }

  if (!parsed || typeof parsed !== 'object') return current;

  const shape = 'command' in parsed ? 'stdio' : 'url' in parsed ? 'url' : null;
  if (shape === null || shape === familyOf(next)) return current;

  return JSON.stringify(STARTER_CONFIG[familyOf(next)], null, 2);
}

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
                key={example.label}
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
                  onChange={(event) => {
                    const next = event.target.value as McpTransport;
                    setTransport(next);
                    setConfig((current) => configForTransport(current, next));
                    setConfigError(null);
                  }}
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
                {transport === 'stdio' ? (
                  <>
                    Needs <code>command</code>; <code>args</code> and <code>env</code> are optional.
                  </>
                ) : (
                  <>
                    Needs <code>url</code>; <code>headers</code> is optional.
                  </>
                )}{' '}
                Values in <code>env</code> and <code>headers</code> are never shown again after
                saving.
              </p>
              {transport === 'http' ? (
                <p className="text-xs text-muted-foreground">
                  Use <code>http</code> for a hosted endpoint that speaks Streamable HTTP, such as
                  GitHub or Composio. Use <code>sse</code> only for a server that specifically
                  offers an SSE endpoint.
                </p>
              ) : null}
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
                      {/* Only the row being tested says so; the others just wait. */}
                      {test.isPending && test.variables === integration.id ? 'Testing…' : 'Test'}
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
