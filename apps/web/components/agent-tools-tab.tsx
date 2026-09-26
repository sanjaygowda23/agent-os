'use client';

/**
 * Assign tools to an agent and set their Section 4 policy: permissions,
 * timeout and retry.
 *
 * Section 7's read/write split is surfaced rather than buried — a write tool
 * is labelled, and the UI refuses to mark one read-only (the API and the
 * runtime both refuse it too).
 */
import { describeMode, isPolicyAllowed, type ToolDescriptor } from '@agent-os/tool-sdk';
import type { AgentTool } from '@agent-os/types';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUpsertAgentTool } from '@/lib/agents';
import { useRemoveAgentTool, useToolCatalog } from '@/lib/tools';

export function AgentToolsTab({ agentId, tools }: { agentId: string; tools: AgentTool[] }) {
  const { data: catalog, isLoading, isError, error } = useToolCatalog();
  const upsert = useUpsertAgentTool(agentId);
  const remove = useRemoveAgentTool(agentId);
  const [query, setQuery] = useState('');

  const assigned = useMemo(() => new Map(tools.map((tool) => [tool.toolName, tool])), [tools]);

  /**
   * What this agent already has, first.
   *
   * The catalogue arrives alphabetically, so a tool you assigned sat wherever
   * its name fell — with seventeen of them you had to hunt for your own
   * configuration. Within each group the original order is kept, so nothing
   * jumps around as you assign things.
   */
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();

    const matches = (catalog ?? []).filter(
      (tool) =>
        !needle ||
        tool.name.toLowerCase().includes(needle) ||
        tool.description.toLowerCase().includes(needle),
    );

    return [
      ...matches.filter((tool) => assigned.has(tool.name)),
      ...matches.filter((tool) => !assigned.has(tool.name)),
    ];
  }, [catalog, assigned, query]);

  if (isError) {
    return <p className="text-sm text-destructive">{(error as Error).message}</p>;
  }
  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Loading tools…</p>;
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Only assigned, enabled tools are offered to the model. Everything else is denied.
      </p>

      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={`Search ${catalog?.length ?? 0} tools`}
          aria-label="Search tools"
          className="pl-10"
        />
      </div>

      {visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No tool matches &ldquo;{query}&rdquo;.
        </p>
      ) : null}

      {visible.map((descriptor) => (
        <ToolRow
          key={descriptor.name}
          descriptor={descriptor}
          assignment={assigned.get(descriptor.name)}
          onSave={(input) => upsert.mutate(input)}
          onRemove={() => remove.mutate(descriptor.name)}
          saving={upsert.isPending}
        />
      ))}

      {upsert.isError ? (
        <p className="text-sm text-destructive">{(upsert.error as Error).message}</p>
      ) : null}
    </div>
  );
}

interface ToolRowProps {
  descriptor: ToolDescriptor;
  assignment: AgentTool | undefined;
  onSave: (input: {
    toolName: string;
    enabled: boolean;
    permissions: { mode: 'read' | 'write'; requiresApproval: boolean };
    timeoutMs: number;
    retryPolicy: { maxAttempts: number; backoffMs: number };
  }) => void;
  onRemove: () => void;
  saving: boolean;
}

function ToolRow({ descriptor, assignment, onSave, onRemove, saving }: ToolRowProps) {
  const [open, setOpen] = useState(false);
  const [timeoutMs, setTimeoutMs] = useState(assignment?.timeoutMs ?? descriptor.defaultTimeoutMs);
  const [maxAttempts, setMaxAttempts] = useState(
    assignment?.retryPolicy.maxAttempts ?? descriptor.defaultRetryPolicy.maxAttempts,
  );
  const [requiresApproval, setRequiresApproval] = useState(
    assignment?.permissions.requiresApproval ?? descriptor.defaultPermissions.requiresApproval,
  );

  const isWrite = descriptor.defaultPermissions.mode === 'write';

  const save = () => {
    const permissions = {
      // A tool's declared mode is not negotiable; only approval is.
      mode: descriptor.defaultPermissions.mode,
      requiresApproval,
    };

    const verdict = isPolicyAllowed(descriptor, { permissions });
    if (!verdict.allowed) return;

    onSave({
      toolName: descriptor.name,
      enabled: true,
      permissions,
      timeoutMs,
      retryPolicy: { maxAttempts, backoffMs: descriptor.defaultRetryPolicy.backoffMs },
    });
    setOpen(false);
  };

  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="font-mono text-sm font-medium">{descriptor.name}</p>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] ${
                isWrite
                  ? 'border border-warning/20 bg-warning-subtle text-warning'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              {describeMode(descriptor.defaultPermissions.mode)}
            </span>
            {assignment ? (
              <span className="rounded border border-success/20 bg-success-subtle px-1.5 py-0.5 text-[10px] font-medium text-success">
                assigned
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{descriptor.description}</p>
          {assignment ? (
            <p className="mt-1 text-xs text-muted-foreground">
              timeout {assignment.timeoutMs}ms · {assignment.retryPolicy.maxAttempts} attempt
              {assignment.retryPolicy.maxAttempts === 1 ? '' : 's'}
              {assignment.permissions.requiresApproval ? ' · needs approval' : ''}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => setOpen((value) => !value)}>
            {open ? 'Close' : assignment ? 'Edit' : 'Assign'}
          </Button>
          {assignment ? (
            <Button variant="ghost" size="sm" onClick={onRemove}>
              Remove
            </Button>
          ) : null}
        </div>
      </div>

      {open ? (
        <div className="mt-4 space-y-3 border-t pt-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor={`${descriptor.name}-timeout`}>Timeout (ms)</Label>
              <Input
                id={`${descriptor.name}-timeout`}
                type="number"
                min={1000}
                max={300000}
                step={1000}
                value={timeoutMs}
                onChange={(event) => setTimeoutMs(Number(event.target.value))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${descriptor.name}-attempts`}>Max attempts</Label>
              <Input
                id={`${descriptor.name}-attempts`}
                type="number"
                min={1}
                max={5}
                value={maxAttempts}
                onChange={(event) => setMaxAttempts(Number(event.target.value))}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={requiresApproval}
              onChange={(event) => setRequiresApproval(event.target.checked)}
            />
            Require approval before each call
          </label>

          {requiresApproval ? (
            <p className="text-xs text-muted-foreground">
              Approval-gated tools are withheld from the model until the human-in-the-loop flow
              arrives in build step 8.
            </p>
          ) : null}

          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
