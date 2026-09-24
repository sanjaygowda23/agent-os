'use client';

/**
 * Agent page with the Section 12 tabs: Chat, Runs, Tools, Memory, Settings.
 *
 * All five tabs are live as of Step 4.
 */
import type { AgentRole } from '@agent-os/types';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';

import { AgentChat } from '@/components/agent-chat';
import { AgentMemoryTab } from '@/components/agent-memory-tab';
import { AgentToolsTab } from '@/components/agent-tools-tab';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { useAgent, useModels, useRuns, useUpdateAgent } from '@/lib/agents';

const TABS = ['Chat', 'Runs', 'Tools', 'Memory', 'Settings'] as const;
type Tab = (typeof TABS)[number];

export default function AgentPage() {
  const params = useParams<{ agentId: string }>();
  const agentId = params.agentId;

  const [tab, setTab] = useState<Tab>('Chat');
  const { data, isLoading } = useAgent(agentId);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Agent not found.</p>;

  const { agent, tools } = data;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{agent.name}</h1>
        <p className="text-sm text-muted-foreground">{agent.model}</p>
      </div>

      <div className="flex gap-1 border-b">
        {TABS.map((entry) => (
          <button
            key={entry}
            type="button"
            onClick={() => setTab(entry)}
            className={cn(
              'border-b-2 px-4 py-2 text-sm transition-colors',
              tab === entry
                ? 'border-primary font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {entry}
          </button>
        ))}
      </div>

      {tab === 'Chat' ? <AgentChat agent={agent} /> : null}
      {tab === 'Runs' ? <RunsTab agentId={agentId} /> : null}
      {tab === 'Tools' ? <AgentToolsTab agentId={agentId} tools={tools} /> : null}
      {tab === 'Memory' ? <AgentMemoryTab agentId={agentId} /> : null}
      {tab === 'Settings' ? <SettingsTab agentId={agentId} agent={agent} /> : null}
    </div>
  );
}

function RunsTab({ agentId }: { agentId: string }) {
  const { data: runs, isLoading } = useRuns(agentId);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!runs || runs.length === 0) {
    return <p className="text-sm text-muted-foreground">No runs yet.</p>;
  }

  return (
    <div className="space-y-2">
      {runs.map((run) => (
        <Link
          key={run.id}
          href={`/runs/${run.id}`}
          className="block rounded-md border px-4 py-3 transition-colors hover:bg-accent"
        >
          <div className="flex items-center justify-between">
            <p className="truncate text-sm font-medium">{run.input || '(no input)'}</p>
            <span className="ml-3 shrink-0 rounded bg-muted px-2 py-1 text-xs">{run.status}</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {run.iterations} iteration{run.iterations === 1 ? '' : 's'} ·{' '}
            {run.totalTokens.toLocaleString()} tokens · est. $
            {Number(run.estimatedCostUsd).toFixed(6)}
          </p>
          {run.error ? <p className="mt-1 text-xs text-destructive">{run.error}</p> : null}
        </Link>
      ))}
    </div>
  );
}

function SettingsTab({
  agentId,
  agent,
}: {
  agentId: string;
  agent: {
    name: string;
    systemPrompt: string;
    model: string;
    temperature: number;
    maxIterations: number;
    role: AgentRole;
    canDelegate: boolean;
  };
}) {
  const updateAgent = useUpdateAgent(agentId);
  const { data: catalog } = useModels();

  const [name, setName] = useState(agent.name);
  const [systemPrompt, setSystemPrompt] = useState(agent.systemPrompt);
  const [model, setModel] = useState(agent.model);
  const [temperature, setTemperature] = useState(agent.temperature);
  const [maxIterations, setMaxIterations] = useState(agent.maxIterations);
  const [canDelegate, setCanDelegate] = useState(agent.canDelegate);

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    updateAgent.mutate({
      name,
      systemPrompt,
      model,
      temperature,
      maxIterations,
      canDelegate,
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Configuration</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" value={name} onChange={(event) => setName(event.target.value)} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="model">Model</Label>
            <select
              id="model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              {catalog?.models.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="prompt">System prompt</Label>
            <textarea
              id="prompt"
              rows={6}
              value={systemPrompt}
              onChange={(event) => setSystemPrompt(event.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="temperature">Temperature</Label>
              <Input
                id="temperature"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onChange={(event) => setTemperature(Number(event.target.value))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="iterations">Max loop iterations</Label>
              <Input
                id="iterations"
                type="number"
                min={1}
                max={50}
                value={maxIterations}
                onChange={(event) => setMaxIterations(Number(event.target.value))}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={canDelegate}
              onChange={(event) => setCanDelegate(event.target.checked)}
            />
            Can delegate to other agents
          </label>
          <p className="-mt-2 text-xs text-muted-foreground">
            Gives this agent a <code>delegate</code> tool over every other agent in the
            workspace. It combines their results into its own answer.
          </p>

          <Button type="submit" disabled={updateAgent.isPending}>
            {updateAgent.isPending ? 'Saving…' : 'Save'}
          </Button>

          {updateAgent.isError ? (
            <p className="text-sm text-destructive">{(updateAgent.error as Error).message}</p>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
