'use client';

import Link from 'next/link';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { AgentRole } from '@agent-os/types';

import { useAgents, useCreateAgent, useModels } from '@/lib/agents';
import { useWorkspaceStore } from '@/stores/workspace-store';

/** Section 3 Phase 6 names researcher, coder, analyst and reviewer. */
const ROLES: { value: AgentRole; label: string; hint: string }[] = [
  { value: 'custom', label: 'Custom', hint: 'A general-purpose agent.' },
  {
    value: 'supervisor',
    label: 'Supervisor',
    hint: 'Delegates to the other agents in this workspace and combines their results.',
  },
  { value: 'researcher', label: 'Researcher', hint: 'Gathers information and reports findings.' },
  { value: 'coder', label: 'Coder', hint: 'Writes, reads and runs code.' },
  { value: 'analyst', label: 'Analyst', hint: 'Compares options and draws conclusions.' },
  { value: 'reviewer', label: 'Reviewer', hint: 'Checks work for errors and gaps.' },
];

export default function AgentsPage() {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const { data: agents, isLoading } = useAgents();
  const { data: catalog } = useModels();
  const createAgent = useCreateAgent();

  const [name, setName] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [model, setModel] = useState('');
  const [role, setRole] = useState<AgentRole>('custom');

  const selectedModel = model || catalog?.defaultModel || '';

  const handleCreate = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !selectedModel) return;

    createAgent.mutate(
      {
        name: name.trim(),
        description: '',
        systemPrompt: systemPrompt.trim(),
        model: selectedModel,
        temperature: 0.7,
        maxTokens: null,
        maxIterations: 10,
        role,
        // Section 6: only a supervisor delegates.
        canDelegate: role === 'supervisor',
        maxDelegationDepth: 2,
      },
      {
        onSuccess: () => {
          setName('');
          setSystemPrompt('');
        },
      },
    );
  };

  if (!workspaceId) {
    return <p className="text-sm text-muted-foreground">Select a workspace first.</p>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Agents</h1>
        <p className="text-sm text-muted-foreground">
          An agent is a system prompt, a model, and the tools it is allowed to use.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>New agent</CardTitle>
          <CardDescription>You can refine the prompt and tools afterwards.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="agent-name">Name</Label>
              <Input
                id="agent-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Researcher"
                maxLength={120}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="agent-role">Role</Label>
              <select
                id="agent-role"
                value={role}
                onChange={(event) => setRole(event.target.value as AgentRole)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {ROLES.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {ROLES.find((entry) => entry.value === role)?.hint}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="agent-model">Model</Label>
              <select
                id="agent-model"
                value={selectedModel}
                onChange={(event) => setModel(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {catalog?.models.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                    {entry.supportsTools ? '' : ' — no tool calling'}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="agent-prompt">System prompt</Label>
              <textarea
                id="agent-prompt"
                value={systemPrompt}
                onChange={(event) => setSystemPrompt(event.target.value)}
                rows={4}
                placeholder="You are a careful research assistant."
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>

            <Button type="submit" disabled={createAgent.isPending || !name.trim()}>
              {createAgent.isPending ? 'Creating…' : 'Create agent'}
            </Button>

            {createAgent.isError ? (
              <p className="text-sm text-destructive">{(createAgent.error as Error).message}</p>
            ) : null}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your agents</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !agents || agents.length === 0 ? (
            <p className="text-sm text-muted-foreground">No agents yet.</p>
          ) : (
            agents.map((agent) => (
              <Link
                key={agent.id}
                href={`/agents/${agent.id}`}
                className="flex items-center justify-between rounded-md border px-4 py-3 transition-colors hover:bg-accent"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">{agent.name}</p>
                    {agent.role !== 'custom' ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                        {agent.role}
                      </span>
                    ) : null}
                    {agent.canDelegate ? (
                      <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-900 dark:bg-blue-950 dark:text-blue-200">
                        delegates
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{agent.model}</p>
                </div>
                <span className="text-xs text-muted-foreground">Open</span>
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
