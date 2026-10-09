'use client';

/**
 * The workflow editor (roadmap Section 3 Phase 8: "Save and execute
 * workflows").
 *
 * Executing shows the run's timeline below the canvas — the same
 * `RunTimeline` the Runs page uses, because a workflow run emits the same
 * `run_events` as an agent run.
 */
import type { WorkflowGraph } from '@agent-os/types';
import { validateWorkflow } from '@agent-os/types';
import { useParams } from 'next/navigation';
import { useState } from 'react';

import { RunTimeline } from '@/components/run-timeline';
import { ListSkeleton } from '@/components/ui/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FieldHint, Label } from '@/components/ui/label';
import { WorkflowBuilder } from '@/components/workflow-builder';
import { useAgents } from '@/lib/agents';
import { useToolCatalog } from '@/lib/tools';
import {
  useExecuteWorkflow,
  useRunEventsPolling,
  useSaveWorkflow,
  useWorkflow,
} from '@/lib/workflows';

export default function WorkflowEditorPage() {
  const params = useParams<{ workflowId: string }>();
  const workflowId = params.workflowId;

  const { data, isLoading } = useWorkflow(workflowId);
  const { data: agents } = useAgents();
  const { data: tools } = useToolCatalog();
  const save = useSaveWorkflow(workflowId);
  const execute = useExecuteWorkflow(workflowId);

  const [graph, setGraph] = useState<WorkflowGraph | null>(null);
  const [input, setInput] = useState('');
  const [runId, setRunId] = useState<string | null>(null);

  const { data: events } = useRunEventsPolling(runId, Boolean(runId));

  // Validated locally as you edit, so problems show before you try to run.
  const current = graph ?? (data?.workflow.graph as WorkflowGraph | undefined);
  const issues = current ? validateWorkflow(current) : [];

  const finished = (events ?? []).some((event) =>
    ['run_completed', 'run_failed', 'run_cancelled'].includes(event.type),
  );

  if (isLoading || !data) {
    return <ListSkeleton rows={3} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{data.workflow.name}</h1>
          <p className="text-sm text-muted-foreground">
            {issues.length === 0
              ? 'Ready to run.'
              : `${issues.length} thing${issues.length === 1 ? '' : 's'} to fix before it can run.`}
          </p>
        </div>

        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            disabled={save.isPending || !graph}
            onClick={() => graph && save.mutate({ graph })}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
          <Button
            disabled={execute.isPending || issues.length > 0}
            onClick={() => execute.mutate(input, { onSuccess: (result) => setRunId(result.runId) })}
          >
            {execute.isPending ? 'Starting…' : 'Run'}
          </Button>
        </div>
      </div>

      {issues.length > 0 ? (
        <div className="rounded-xl border border-warning/30 bg-warning-subtle px-4 py-3">
          <ul className="space-y-1 text-xs">
            {issues.map((issue, index) => (
              <li key={index}>
                {issue.nodeId ? <code className="mr-1">{issue.nodeId}</code> : null}
                {issue.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="workflow-input">Starting input</Label>
        <Input
          id="workflow-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Given to the first node, e.g. the topic to research."
        />
        {/* Not a blocker: a tool-only workflow, or an agent whose instruction
            already names the topic, needs no input. But the box clears on
            every reload, and an agent run on nothing asks "which topic?" and
            still reports success, so say so before Run rather than after. */}
        {input.trim() === '' ? (
          <FieldHint className="text-warning">
            Empty. The first node will get only its own instruction.
          </FieldHint>
        ) : null}
      </div>

      <WorkflowBuilder
        graph={data.workflow.graph as WorkflowGraph}
        agents={agents ?? []}
        tools={tools ?? []}
        onChange={setGraph}
      />

      {save.isError ? (
        <p className="text-sm text-destructive">{(save.error as Error).message}</p>
      ) : null}
      {execute.isError ? (
        <p className="text-sm text-destructive">{(execute.error as Error).message}</p>
      ) : null}

      {runId ? (
        <Card>
          <CardHeader>
            <CardTitle>Execution</CardTitle>
          </CardHeader>
          <CardContent>
            <RunTimeline events={events ?? []} live={!finished} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
