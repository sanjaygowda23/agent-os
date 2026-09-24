'use client';

/**
 * Visual workflow builder (roadmap Section 8: React Flow; Section 3 Phase 8).
 *
 * > Agent, tool, condition, parallel, approval and end nodes
 * > Save and execute workflows
 *
 * Exactly those six node types and no more. Each is a thin wrapper over the
 * thing that already exists — an agent runs its Section 5 loop, a tool goes
 * through the Section 4 registry, an approval uses the Step 8 table — so the
 * builder adds a way to arrange capabilities, not a second set of them.
 */
import type { Agent, WorkflowEdge, WorkflowGraph, WorkflowNodeType } from '@agent-os/types';
import type { ToolDescriptor } from '@agent-os/tool-sdk';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { Bot, Flag, GitBranch, Split, Wrench, ShieldQuestion } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import '@xyflow/react/dist/style.css';

import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

const NODE_META: Record<
  WorkflowNodeType,
  { label: string; icon: typeof Bot; hint: string; accent: string }
> = {
  agent: {
    label: 'Agent',
    icon: Bot,
    hint: 'Runs an agent and passes on its answer.',
    accent: 'border-info/30 bg-info-subtle text-info',
  },
  tool: {
    label: 'Tool',
    icon: Wrench,
    hint: 'Calls one tool directly, with no model involved.',
    accent: 'border-border-strong bg-muted text-muted-foreground',
  },
  condition: {
    label: 'Condition',
    icon: GitBranch,
    hint: 'Tests the incoming output and picks a branch.',
    accent: 'border-warning/30 bg-warning-subtle text-warning',
  },
  parallel: {
    label: 'Parallel',
    icon: Split,
    hint: 'Runs its branches at the same time.',
    accent: 'border-primary/30 bg-primary-subtle text-primary',
  },
  approval: {
    label: 'Approval',
    icon: ShieldQuestion,
    hint: 'Pauses until a person approves.',
    accent: 'border-warning/35 bg-warning-subtle text-warning',
  },
  end: {
    label: 'End',
    icon: Flag,
    hint: 'Stops here; its input is the result.',
    accent: 'border-success/30 bg-success-subtle text-success',
  },
};

type FlowNode = Node<Record<string, unknown>>;

/** One node on the canvas. */
function WorkflowNodeCard({ data, type, selected }: NodeProps) {
  const meta = NODE_META[(type ?? 'agent') as WorkflowNodeType];
  const Icon = meta.icon;
  const nodeType = (type ?? 'agent') as WorkflowNodeType;

  const summary =
    nodeType === 'agent'
      ? ((data.agentName as string) ?? 'No agent chosen')
      : nodeType === 'tool'
        ? ((data.toolName as string) ?? 'No tool chosen')
        : nodeType === 'condition'
          ? ((data.expression as string) ?? 'No test')
          : meta.hint;

  return (
    <div
      className={cn(
        'min-w-[186px] rounded-xl border bg-card px-3 py-2.5 shadow-elevated',
        'transition-all duration-150 ease-out hover:-translate-y-px hover:shadow-floating',
        meta.accent,
        selected && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
      )}
    >
      {/* Every node can receive input, including the entry ones — a node with
          no incoming edge is simply where execution starts. */}
      <Handle
        type="target"
        position={Position.Top}
        className="!size-2 !border-2 !border-card !bg-muted-foreground"
      />

      <div className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-card/80 shadow-subtle">
          <Icon className="size-3.5" aria-hidden />
        </span>
        <span className="truncate text-xs font-semibold text-foreground">
          {(data.label as string) || meta.label}
        </span>
      </div>
      <p className="mt-1.5 truncate text-[10px] leading-relaxed text-foreground/60">{summary}</p>

      {/* A condition has two labelled outputs; everything except end has one. */}
      {nodeType === 'condition' ? (
        <>
          <Handle
            id="true"
            type="source"
            position={Position.Bottom}
            style={{ left: '30%' }}
            className="!bg-success"
          />
          <Handle
            id="false"
            type="source"
            position={Position.Bottom}
            style={{ left: '70%' }}
            className="!bg-destructive"
          />
        </>
      ) : nodeType !== 'end' ? (
        <Handle
          type="source"
          position={Position.Bottom}
          className="!size-2 !border-2 !border-card !bg-muted-foreground"
        />
      ) : null}
    </div>
  );
}

const NODE_TYPES = {
  agent: WorkflowNodeCard,
  tool: WorkflowNodeCard,
  condition: WorkflowNodeCard,
  parallel: WorkflowNodeCard,
  approval: WorkflowNodeCard,
  end: WorkflowNodeCard,
};

export interface WorkflowBuilderProps {
  graph: WorkflowGraph;
  agents: Agent[];
  tools: ToolDescriptor[];
  onChange: (graph: WorkflowGraph) => void;
}

export function WorkflowBuilder({ graph, agents, tools, onChange }: WorkflowBuilderProps) {
  const initialNodes = useMemo<FlowNode[]>(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position,
        data: {
          ...node.data,
          agentName: agents.find((agent) => agent.id === node.data.agentId)?.name,
        } as Record<string, unknown>,
      })),
    // Built once; the canvas owns its state afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const initialEdges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? undefined,
        label:
          edge.sourceHandle === 'false' ? 'no' : edge.sourceHandle === 'true' ? 'yes' : undefined,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const [selected, setSelected] = useState<string | null>(null);

  // Lift the canvas back into the parent's shape on every change, so "save"
  // never has to reach into React Flow's internals.
  useEffect(() => {
    onChange({
      nodes: nodes.map((node) => ({
        id: node.id,
        type: (node.type ?? 'agent') as WorkflowNodeType,
        position: node.position,
        data: {
          label: (node.data.label as string) ?? '',
          agentId: (node.data.agentId as string) ?? null,
          prompt: (node.data.prompt as string) ?? null,
          toolName: (node.data.toolName as string) ?? null,
          toolArguments: (node.data.toolArguments as Record<string, unknown>) ?? null,
          expression: (node.data.expression as string) ?? null,
          reason: (node.data.reason as string) ?? null,
        },
      })),
      edges: edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? null,
        label: typeof edge.label === 'string' ? edge.label : null,
      })) as WorkflowEdge[],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges]);

  const connect = useCallback(
    (connection: Connection) =>
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            label:
              connection.sourceHandle === 'false'
                ? 'no'
                : connection.sourceHandle === 'true'
                  ? 'yes'
                  : undefined,
          },
          current,
        ),
      ),
    [setEdges],
  );

  const addNode = (type: WorkflowNodeType) => {
    const id = `${type}-${Date.now().toString(36)}`;
    setNodes((current) => [
      ...current,
      {
        id,
        type,
        // Staggered so a new node never lands exactly on the last one.
        position: { x: 120 + current.length * 40, y: 80 + current.length * 70 },
        data: { label: NODE_META[type].label },
      },
    ]);
  };

  const update = (nodeId: string, patch: Record<string, unknown>) =>
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, data: { ...node.data, ...patch } } : node,
      ),
    );

  const removeSelected = () => {
    if (!selected) return;
    setNodes((current) => current.filter((node) => node.id !== selected));
    setEdges((current) =>
      current.filter((edge) => edge.source !== selected && edge.target !== selected),
    );
    setSelected(null);
  };

  const active = nodes.find((node) => node.id === selected);
  const activeType = (active?.type ?? 'agent') as WorkflowNodeType;

  return (
    <div className="flex h-[640px] gap-3">
      <div className="min-w-0 flex-1 rounded-lg border">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={connect}
          onNodeClick={(_event, node) => setSelected(node.id)}
          onPaneClick={() => setSelected(null)}
          fitView
          proOptions={{ hideAttribution: false }}
        >
          <Background />
          <Controls />
        </ReactFlow>
      </div>

      <div className="w-72 shrink-0 space-y-4 overflow-y-auto rounded-lg border p-3">
        <div>
          <p className="text-xs font-medium uppercase text-muted-foreground">Add a node</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(Object.keys(NODE_META) as WorkflowNodeType[]).map((type) => {
              const Icon = NODE_META[type].icon;
              return (
                <Button
                  key={type}
                  variant="outline"
                  size="sm"
                  className="justify-start"
                  onClick={() => addNode(type)}
                  title={NODE_META[type].hint}
                >
                  <Icon className="h-3 w-3" />
                  {NODE_META[type].label}
                </Button>
              );
            })}
          </div>
        </div>

        {active ? (
          <div className="space-y-3 border-t pt-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium uppercase text-muted-foreground">
                {NODE_META[activeType].label}
              </p>
              <Button variant="ghost" size="sm" onClick={removeSelected}>
                Remove
              </Button>
            </div>

            <div className="space-y-2">
              <Label htmlFor="node-label">Label</Label>
              <Input
                id="node-label"
                value={(active.data.label as string) ?? ''}
                onChange={(event) => update(active.id, { label: event.target.value })}
              />
            </div>

            {activeType === 'agent' ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="node-agent">Agent</Label>
                  <Select
                    id="node-agent"
                    value={(active.data.agentId as string) ?? ''}
                    onChange={(event) => {
                      const agent = agents.find((entry) => entry.id === event.target.value);
                      update(active.id, { agentId: event.target.value, agentName: agent?.name });
                    }}
                  >
                    <option value="">Choose an agent…</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="node-prompt">Instruction</Label>
                  <Textarea
                    id="node-prompt"
                    rows={4}
                    value={(active.data.prompt as string) ?? ''}
                    onChange={(event) => update(active.id, { prompt: event.target.value })}
                    placeholder="What should this agent do with the input?"
                  />
                </div>
              </>
            ) : null}

            {activeType === 'tool' ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="node-tool">Tool</Label>
                  <Select
                    id="node-tool"
                    value={(active.data.toolName as string) ?? ''}
                    onChange={(event) => update(active.id, { toolName: event.target.value })}
                  >
                    <option value="">Choose a tool…</option>
                    {tools
                      .filter((tool) => !tool.defaultPermissions.requiresApproval)
                      .map((tool) => (
                        <option key={tool.name} value={tool.name}>
                          {tool.name}
                        </option>
                      ))}
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Approval-gated tools are not listed — put an approval node before the tool
                    instead, so the pause is visible in the graph.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="node-args">Arguments (JSON)</Label>
                  <Textarea
                    id="node-args"
                    rows={4}
                    value={JSON.stringify(active.data.toolArguments ?? {}, null, 2)}
                    onChange={(event) => {
                      try {
                        update(active.id, { toolArguments: JSON.parse(event.target.value) });
                      } catch {
                        // Keep the last valid value while it is being typed.
                      }
                    }}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                  />
                </div>
              </>
            ) : null}

            {activeType === 'condition' ? (
              <div className="space-y-2">
                <Label htmlFor="node-expression">Test</Label>
                <Input
                  id="node-expression"
                  value={(active.data.expression as string) ?? ''}
                  onChange={(event) => update(active.id, { expression: event.target.value })}
                  placeholder="contains: error"
                />
                <p className="text-xs text-muted-foreground">
                  <code>contains:</code>, <code>not-contains:</code>, <code>equals:</code>,{' '}
                  <code>matches:</code>, <code>empty</code>, <code>not-empty</code> — tested against
                  the incoming output.
                </p>
              </div>
            ) : null}

            {activeType === 'approval' ? (
              <div className="space-y-2">
                <Label htmlFor="node-reason">What is being approved?</Label>
                <Textarea
                  id="node-reason"
                  rows={3}
                  value={(active.data.reason as string) ?? ''}
                  onChange={(event) => update(active.id, { reason: event.target.value })}
                  placeholder="Generating and sending the final report."
                />
              </div>
            ) : null}

            {activeType === 'parallel' || activeType === 'end' ? (
              <p className="text-xs text-muted-foreground">{NODE_META[activeType].hint}</p>
            ) : null}
          </div>
        ) : (
          <p className="border-t pt-3 text-xs text-muted-foreground">
            Select a node to configure it. Drag from a node&apos;s bottom handle to connect it to
            the next one.
          </p>
        )}
      </div>
    </div>
  );
}
