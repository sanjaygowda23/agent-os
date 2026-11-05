'use client';

import type { AgentRole } from '@agent-os/types';
import { Bot, ChevronRight, Plus, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldError, FieldHint, Label } from '@/components/ui/label';
import { Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ListSkeleton } from '@/components/ui/states';
import { useAgents, useCreateAgent, useModels } from '@/lib/agents';
import { cn } from '@/lib/utils';
import { toast } from '@/stores/toast-store';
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

  /**
   * The form is collapsed by default. It used to sit permanently above the
   * list, which pushed the thing people came for below the fold on every
   * visit — you create an agent once and then open it a hundred times.
   */
  const [composing, setComposing] = useState(false);
  const [name, setName] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [model, setModel] = useState('');
  const [role, setRole] = useState<AgentRole>('custom');
  const [maxTokens, setMaxTokens] = useState('');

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
        // Blank means "use the model's catalogue default", which is what
        // the runtime applies when this is null.
        maxTokens: maxTokens.trim() ? Number(maxTokens) : null,
        maxIterations: 10,
        role,
        // Section 6: only a supervisor delegates.
        canDelegate: role === 'supervisor',
        maxDelegationDepth: 2,
      },
      {
        onSuccess: ({ agent }) => {
          setName('');
          setSystemPrompt('');
          setMaxTokens('');
          setComposing(false);
          toast.success(`${agent.name} created`, 'Assign it tools from its Tools tab.');
        },
      },
    );
  };

  if (!workspaceId) {
    return (
      <div className="mx-auto max-w-4xl">
        <EmptyState
          icon={Bot}
          title="Select a workspace first"
          description="Agents belong to a workspace. Pick one from the switcher above, or create your first."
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
        title="Agents"
        description="An agent is a system prompt, a model, and the tools it is allowed to use."
        actions={
          <Button
            onClick={() => setComposing((value) => !value)}
            variant={composing ? 'outline' : 'default'}
          >
            {composing ? <X /> : <Plus />}
            {composing ? 'Cancel' : 'New agent'}
          </Button>
        }
      />

      {composing ? (
        <Card variant="raised" className="animate-slide-up">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" aria-hidden />
              New agent
            </CardTitle>
            <CardDescription>You can refine the prompt and tools afterwards.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="agent-name">Name</Label>
                  <Input
                    id="agent-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Researcher"
                    maxLength={120}
                    autoFocus
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="agent-model">Model</Label>
                  <Select
                    id="agent-model"
                    value={selectedModel}
                    onChange={(event) => setModel(event.target.value)}
                  >
                    {catalog?.models.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                        {entry.supportsTools ? '' : ' — no tool calling'}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="agent-max-tokens">Max reply length</Label>
                  <Input
                    id="agent-max-tokens"
                    type="number"
                    min={256}
                    max={200000}
                    value={maxTokens}
                    onChange={(event) => setMaxTokens(event.target.value)}
                    placeholder="Model default"
                    aria-describedby="agent-max-tokens-hint"
                  />
                  <FieldHint id="agent-max-tokens-hint">
                    Tokens per reply, at least 256. Leave blank to use the model&rsquo;s default —
                    some gateways reserve credit for the whole output window and refuse the call
                    without one.
                  </FieldHint>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="agent-role">Role</Label>
                <div className="flex flex-wrap gap-1.5">
                  {ROLES.map((entry) => (
                    <button
                      key={entry.value}
                      type="button"
                      onClick={() => setRole(entry.value)}
                      aria-pressed={role === entry.value}
                      className={cn(
                        'rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-all duration-150 ease-out',
                        role === entry.value
                          ? 'border-primary bg-primary-subtle text-primary shadow-subtle'
                          : 'border-border bg-card text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
                {/* The real select stays for keyboard and form semantics. */}
                <Select
                  id="agent-role"
                  value={role}
                  onChange={(event) => setRole(event.target.value as AgentRole)}
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden
                >
                  {ROLES.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </Select>
                <FieldHint>{ROLES.find((entry) => entry.value === role)?.hint}</FieldHint>
              </div>

              <div className="space-y-2">
                <Label htmlFor="agent-prompt">System prompt</Label>
                <Textarea
                  id="agent-prompt"
                  value={systemPrompt}
                  onChange={(event) => setSystemPrompt(event.target.value)}
                  rows={4}
                  placeholder="You are a careful research assistant."
                />
              </div>

              {createAgent.isError ? (
                <FieldError>{(createAgent.error as Error).message}</FieldError>
              ) : null}

              <div className="flex items-center gap-2">
                <Button type="submit" loading={createAgent.isPending} disabled={!name.trim()}>
                  Create agent
                </Button>
                <Button type="button" variant="ghost" onClick={() => setComposing(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : !agents || agents.length === 0 ? (
        <EmptyState
          icon={Bot}
          title="No agents yet"
          description="An agent needs a name, a model and a prompt. Everything else can change later."
          action={
            <Button onClick={() => setComposing(true)}>
              <Plus />
              Create your first agent
            </Button>
          }
        />
      ) : (
        <ul className="space-y-2.5">
          {agents.map((agent, index) => (
            <li
              key={agent.id}
              className="animate-in-up"
              style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
            >
              <Link
                href={`/agents/${agent.id}`}
                className="group flex items-center gap-4 rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:-translate-y-px hover:border-border-strong hover:shadow-elevated"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-subtle text-primary transition-transform duration-150 ease-out group-hover:scale-105">
                  <Bot className="size-[18px]" aria-hidden />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium">{agent.name}</p>
                    {agent.role !== 'custom' ? (
                      <Badge tone="outline" size="sm" className="capitalize">
                        {agent.role}
                      </Badge>
                    ) : null}
                    {agent.canDelegate ? (
                      <Badge tone="brand" size="sm">
                        Delegates
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                    {agent.model}
                  </p>
                </div>

                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground/60 transition-transform duration-150 ease-out group-hover:translate-x-0.5 group-hover:text-foreground"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
