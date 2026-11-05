'use client';

/**
 * Agent page with the Section 12 tabs: Chat, Runs, Tools, Memory, Settings.
 *
 * All five tabs are live as of Step 4.
 */
import type { AgentRole } from '@agent-os/types';
import { ArrowLeft, Bot, Check, FileText } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { AgentChat } from '@/components/agent-chat';
import { AgentMemoryTab } from '@/components/agent-memory-tab';
import { AgentToolsTab } from '@/components/agent-tools-tab';
import { ConfirmDelete } from '@/components/confirm-delete';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { FieldError, FieldHint, Label } from '@/components/ui/label';
import { EmptyState, ListSkeleton, Skeleton } from '@/components/ui/states';
import {
  useAgent,
  useConversations,
  useDeleteAgent,
  useModels,
  useRuns,
  useUpdateAgent,
} from '@/lib/agents';
import { cn } from '@/lib/utils';

const TABS = ['Chat', 'Runs', 'Tools', 'Memory', 'Settings'] as const;
type Tab = (typeof TABS)[number];

export default function AgentPage() {
  const params = useParams<{ agentId: string }>();
  const agentId = params.agentId;
  // Set by the Conversations page, so a row opens that thread rather than
  // whichever one this agent used last.
  const conversationId = useSearchParams().get('conversation');

  const [tab, setTab] = useState<Tab>('Chat');
  const { data, isLoading } = useAgent(agentId);

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-4xl">
        <EmptyState
          icon={Bot}
          title="Agent not found"
          description="It may belong to another workspace, or have been deleted."
          action={
            <Button variant="outline" asChild>
              <Link href="/agents">
                <ArrowLeft />
                Back to agents
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  const { agent, tools } = data;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Link
          href="/agents"
          className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          Agents
        </Link>

        <div className="mt-3 flex items-center gap-3.5">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary">
            <Bot className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-[24px] font-semibold leading-tight tracking-[-0.022em]">
              {agent.name}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">{agent.model}</span>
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
              <Badge tone="neutral" size="sm">
                {tools.length} tool{tools.length === 1 ? '' : 's'}
              </Badge>
            </div>
          </div>
        </div>
      </div>

      {/* Segmented control. A pill that slides reads as one control rather
          than five buttons that happen to sit together. */}
      <div
        role="tablist"
        aria-label="Agent sections"
        className="inline-flex w-full max-w-lg gap-0.5 rounded-xl border border-border bg-surface p-1 shadow-subtle"
      >
        {TABS.map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            aria-selected={tab === entry}
            onClick={() => setTab(entry)}
            className={cn(
              'flex-1 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all duration-150 ease-out',
              tab === entry
                ? 'bg-card text-foreground shadow-subtle'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {entry}
          </button>
        ))}
      </div>

      <div className="animate-fade-in">
        {tab === 'Chat' ? (
          <AgentChat
            key={conversationId ?? 'latest'}
            agent={agent}
            initialConversationId={conversationId}
          />
        ) : null}
        {tab === 'Runs' ? <RunsTab agentId={agentId} /> : null}
        {tab === 'Tools' ? <AgentToolsTab agentId={agentId} tools={tools} /> : null}
        {tab === 'Memory' ? <AgentMemoryTab agentId={agentId} /> : null}
        {tab === 'Settings' ? <SettingsTab agentId={agentId} agent={agent} /> : null}
      </div>
    </div>
  );
}

function RunsTab({ agentId }: { agentId: string }) {
  const { data: runs, isLoading } = useRuns(agentId);

  if (isLoading) return <ListSkeleton rows={3} />;
  if (!runs || runs.length === 0) {
    return (
      <EmptyState
        icon={FileText}
        title="No runs yet"
        description="Send this agent a message from the Chat tab and its execution will appear here."
      />
    );
  }

  return (
    <div className="space-y-2.5">
      {runs.map((run, index) => (
        <Link
          key={run.id}
          href={`/runs/${run.id}`}
          className="animate-in-up block rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:-translate-y-px hover:border-border-strong hover:shadow-elevated"
          style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">
              {run.input || <span className="text-muted-foreground">(no input)</span>}
            </p>
            <StatusBadge status={run.status} className="shrink-0" />
          </div>
          <p className="tabular mt-1.5 text-xs text-muted-foreground">
            {run.iterations} step{run.iterations === 1 ? '' : 's'} ·{' '}
            {run.totalTokens.toLocaleString()} tokens · ${Number(run.estimatedCostUsd).toFixed(6)}
          </p>
          {run.error ? <p className="mt-1.5 text-xs text-destructive">{run.error}</p> : null}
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
    maxTokens: number | null;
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
  const [maxTokens, setMaxTokens] = useState(agent.maxTokens?.toString() ?? '');
  const [canDelegate, setCanDelegate] = useState(agent.canDelegate);

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    updateAgent.mutate({
      name,
      systemPrompt,
      model,
      temperature,
      maxIterations,
      maxTokens: maxTokens.trim() ? Number(maxTokens) : null,
      canDelegate,
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Configuration</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={save} className="space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="name">Name</Label>
                <Input id="name" value={name} onChange={(event) => setName(event.target.value)} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="model">Model</Label>
                <Select id="model" value={model} onChange={(event) => setModel(event.target.value)}>
                  {catalog?.models.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="prompt">System prompt</Label>
              <Textarea
                id="prompt"
                rows={7}
                value={systemPrompt}
                onChange={(event) => setSystemPrompt(event.target.value)}
              />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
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
                <FieldHint>0 is deterministic, 2 is unpredictable.</FieldHint>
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
                <FieldHint>The run stops here even if the agent is not finished.</FieldHint>
              </div>

              <div className="space-y-2">
                <Label htmlFor="max-tokens">Max reply length</Label>
                <Input
                  id="max-tokens"
                  type="number"
                  min={256}
                  max={200000}
                  value={maxTokens}
                  onChange={(event) => setMaxTokens(event.target.value)}
                  placeholder="Model default"
                />
                <FieldHint>
                  Tokens per reply, at least 256. Blank uses the model&rsquo;s catalogue default.
                </FieldHint>
              </div>
            </div>

            {/* `relative` anchors the sr-only checkbox. Without it the input is
                placed against the page, far below the scrolled <main>, and
                focusing it on click scrolled the overflow-hidden shell up,
                leaving a gap at the bottom of the window. */}
            <label
              className={cn(
                'relative flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors',
                canDelegate
                  ? 'border-primary-muted bg-primary-subtle'
                  : 'border-border bg-card hover:border-border-strong',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 grid size-[18px] shrink-0 place-items-center rounded border transition-colors',
                  canDelegate
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border-strong bg-card',
                )}
              >
                {canDelegate ? <Check className="size-3" strokeWidth={3} aria-hidden /> : null}
              </span>
              <input
                type="checkbox"
                className="sr-only"
                checked={canDelegate}
                onChange={(event) => setCanDelegate(event.target.checked)}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Can delegate to other agents</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  Gives this agent a <code className="font-mono">delegate</code> tool over every
                  other agent in the workspace. It combines their results into its own answer.
                </span>
              </span>
            </label>

            {updateAgent.isError ? (
              <FieldError>{(updateAgent.error as Error).message}</FieldError>
            ) : null}

            <div className="flex items-center gap-3">
              <Button type="submit" loading={updateAgent.isPending}>
                Save changes
              </Button>
              {updateAgent.isSuccess && !updateAgent.isPending ? (
                <span className="flex items-center gap-1.5 text-xs font-medium text-success">
                  <Check className="size-3.5" aria-hidden />
                  Saved
                </span>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <DeleteAgentCard agentId={agentId} name={agent.name} />
    </div>
  );
}

/**
 * Deleting is here, at the bottom of Settings, rather than on the agents list:
 * it cascades to the agent's conversations, runs and tasks, so it belongs next
 * to the configuration it destroys and away from a list you scroll quickly.
 */
function DeleteAgentCard({ agentId, name }: { agentId: string; name: string }) {
  const router = useRouter();
  const remove = useDeleteAgent();
  const { data: conversations } = useConversations(agentId);
  const count = conversations?.length ?? 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Delete agent</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Removes {name}
          {count > 0 ? ` and its ${count} conversation${count === 1 ? '' : 's'}` : ''}, along with
          its runs, tasks and tool settings. This cannot be undone.
        </p>
        <ConfirmDelete
          label="Delete agent"
          question={`Delete ${name}?`}
          pending={remove.isPending}
          onConfirm={() => remove.mutate(agentId, { onSuccess: () => router.push('/agents') })}
        />
        {remove.isError ? (
          <p className="w-full text-sm text-destructive">{(remove.error as Error).message}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
