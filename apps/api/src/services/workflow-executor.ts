/**
 * Workflow execution (roadmap Section 3 Phase 8: "Save and execute workflows").
 *
 * A workflow is **deterministic orchestration**, which is the opposite of the
 * Section 5 loop: the graph decides what happens next, not the model. So this
 * is a separate executor rather than a mode of the loop — but it emits the
 * same `run_events`, so the Section 12 timeline renders a workflow run and an
 * agent run identically, and the UI needs to know nothing about the
 * difference.
 *
 * Nodes are the six Section 3 Phase 8 types and nothing else:
 *
 * | node       | does                                                      |
 * |------------|-----------------------------------------------------------|
 * | `agent`    | runs an agent's own loop, its answer becomes the output   |
 * | `tool`     | calls one tool directly, no model involved                |
 * | `condition`| tests the incoming output, follows the true/false branch  |
 * | `parallel` | runs its outgoing branches at the same time               |
 * | `approval` | pauses for a human (Section 7)                            |
 * | `end`      | stops, and its input is the workflow's result             |
 */
import {
  agents,
  and,
  approvals,
  eq,
  getDatabase,
  runEvents,
  runs,
  sql,
  workflows,
} from '@agent-os/database';
import type { ConditionOperator, WorkflowGraph, WorkflowNode } from '@agent-os/types';
import { CONDITION_OPERATORS, validateWorkflow } from '@agent-os/types';

import { runtimeHeaders, streamRun } from './agent-runtime-client.js';
import { RunRecorder } from './run-recorder.js';
import { buildRunRequest } from './run-request.js';

/** A workflow cannot loop forever, whatever the graph says. */
const MAX_STEPS = 50;

/** How long a node waits for a human before the workflow gives up. */
const APPROVAL_TIMEOUT_MS = 15 * 60 * 1000;
const APPROVAL_POLL_MS = 2000;

interface Context {
  runId: string;
  workspaceId: string;
  /** Each node's output, so a downstream node can read it. */
  outputs: Map<string, string>;
  seq: number;
  steps: number;
}

async function emit(context: Context, type: string, data: Record<string, unknown>): Promise<void> {
  await getDatabase()
    .insert(runEvents)
    .values({
      workspaceId: context.workspaceId,
      runId: context.runId,
      seq: context.seq++,
      type: type as never,
      data,
    });
}

/**
 * Evaluate a condition.
 *
 * Deliberately not an expression language: `contains:`, `equals:`, `empty` and
 * `not-empty` over the incoming output. A workflow condition that could run
 * arbitrary code would be the same hole `tools/calculator.py` exists to avoid,
 * and Section 14 warns against building a language nobody asked for.
 */
/**
 * One implementation per operator, keyed by the shared list in
 * @agent-os/types. Typing it as a full Record is the point: adding an
 * operator there without handling it here is a compile error, rather than a
 * test that quietly evaluates false for every run.
 */
const COMPARATORS: Record<ConditionOperator, (text: string, operand: string) => boolean> = {
  contains: (text, operand) => text.toLowerCase().includes(operand.toLowerCase()),
  'not-contains': (text, operand) => !text.toLowerCase().includes(operand.toLowerCase()),
  equals: (text, operand) => text.toLowerCase() === operand.toLowerCase(),
  matches: (text, operand) => {
    try {
      return new RegExp(operand, 'i').test(text);
    } catch {
      // A bad pattern is false, not a crash.
      return false;
    }
  },
};

function isConditionOperator(value: string): value is ConditionOperator {
  return (CONDITION_OPERATORS as readonly string[]).includes(value);
}

export function evaluateCondition(expression: string, input: string): boolean {
  const text = input.trim();
  const raw = expression.trim();
  const lowered = raw.toLowerCase();

  if (lowered === 'empty') return text.length === 0;
  if (lowered === 'not-empty') return text.length > 0;

  const [operator = '', ...rest] = raw.split(':');
  const operand = rest.join(':').trim();
  const name = operator.trim().toLowerCase();

  if (!isConditionOperator(name)) {
    // An unrecognised expression is false rather than silently true: a
    // workflow should not take a branch because its test was malformed.
    // validateWorkflow refuses these before a run starts, so reaching here
    // means the graph was stored before that check existed.
    return false;
  }

  return COMPARATORS[name](text, operand);
}

function outgoing(graph: WorkflowGraph, nodeId: string, branch?: string) {
  return graph.edges.filter(
    (edge) =>
      edge.source === nodeId && (branch === undefined || (edge.sourceHandle ?? 'true') === branch),
  );
}

/** Run one agent node by driving its own Section 5 loop. */
async function runAgentNode(node: WorkflowNode, input: string, context: Context): Promise<string> {
  const db = getDatabase();

  const [agent] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, node.data.agentId!), eq(agents.workspaceId, context.workspaceId)))
    .limit(1);

  if (!agent) throw new Error(`Agent for node "${node.data.label || node.id}" no longer exists.`);

  // The node's prompt, with the upstream output appended when there is one.
  const prompt = [node.data.prompt?.trim(), input.trim()].filter(Boolean).join('\n\n');

  const [child] = await db
    .insert(runs)
    .values({
      workspaceId: context.workspaceId,
      agentId: agent.id,
      status: 'queued',
      model: agent.model,
      input: prompt || 'Continue.',
      parentRunId: context.runId,
      depth: 1,
    })
    .returning({ id: runs.id });

  const built = await buildRunRequest(child!.id, context.workspaceId);
  if (!built) throw new Error('Could not prepare the agent node.');

  // The same recorder an ordinary run uses, so a step's timeline, status,
  // token usage and cost are stored the same way. This loop used to read
  // only the final output and drop every other event - usage included - so
  // a workflow reported 0 tokens and $0 for model calls that were paid for.
  const recorder = new RunRecorder({
    runId: child!.id,
    workspaceId: context.workspaceId,
    conversationId: null,
    agentId: agent.id,
    input: prompt,
  });

  let output = '';
  let failure: string | null = null;
  let lastSeq = 0;

  try {
    for await (const event of streamRun(built.request)) {
      lastSeq = event.seq;
      await recorder.record(event);

      if (event.type === 'run_completed') {
        output = (event.data as { output?: string }).output ?? '';
      } else if (event.type === 'run_failed') {
        failure = (event.data as { error?: string }).error ?? 'The agent failed.';
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : 'The agent runtime stream failed.';
    await recorder.failUnfinished(failure, lastSeq + 1);
  }

  if (failure) throw new Error(failure);

  return output;
}

/**
 * What a workflow run cost: the sum of its agent steps.
 *
 * The steps are child runs, each with its usage recorded by RunRecorder. Tool,
 * condition and approval steps call no model and cost nothing.
 */
async function childUsage(runId: string) {
  const [row] = await getDatabase()
    .select({
      promptTokens: sql<number>`coalesce(sum(${runs.promptTokens}), 0)::int`,
      completionTokens: sql<number>`coalesce(sum(${runs.completionTokens}), 0)::int`,
      totalTokens: sql<number>`coalesce(sum(${runs.totalTokens}), 0)::int`,
      estimatedCostUsd: sql<string>`coalesce(sum(${runs.estimatedCostUsd}), 0)::text`,
    })
    .from(runs)
    .where(eq(runs.parentRunId, runId));

  return {
    promptTokens: row?.promptTokens ?? 0,
    completionTokens: row?.completionTokens ?? 0,
    totalTokens: row?.totalTokens ?? 0,
    estimatedCostUsd: Number(row?.estimatedCostUsd ?? 0),
  };
}

/** Pause for a human (Section 7), reusing the Step 8 approvals table. */
async function awaitApproval(
  node: WorkflowNode,
  input: string,
  context: Context,
): Promise<boolean> {
  const db = getDatabase();

  const [approval] = await db
    .insert(approvals)
    .values({
      workspaceId: context.workspaceId,
      runId: context.runId,
      toolCallId: `workflow:${node.id}`,
      toolName: node.data.label || 'Workflow approval',
      arguments: { reason: node.data.reason ?? '', input: input.slice(0, 2000) },
      expiresAt: new Date(Date.now() + APPROVAL_TIMEOUT_MS),
    })
    .returning({ id: approvals.id });

  // Usage is otherwise only summed when the run ends, so a workflow paused
  // here after real work read as 0 steps, 0 tokens, $0 for as long as it waited.
  const usage = await childUsage(context.runId);
  await db
    .update(runs)
    .set({ status: 'awaiting_approval', iterations: context.steps, ...usageColumns(usage) })
    .where(eq(runs.id, context.runId));

  await emit(context, 'approval_requested', {
    iteration: context.steps,
    toolCallId: `workflow:${node.id}`,
    name: node.data.label || 'Workflow approval',
    approvalId: approval!.id,
  });

  const deadline = Date.now() + APPROVAL_TIMEOUT_MS;

  for (;;) {
    const [current] = await db
      .select({ status: approvals.status })
      .from(approvals)
      .where(eq(approvals.id, approval!.id))
      .limit(1);

    if (current && current.status !== 'pending') {
      const approved = current.status === 'approved';

      await db.update(runs).set({ status: 'running' }).where(eq(runs.id, context.runId));
      await emit(context, 'approval_resolved', {
        iteration: context.steps,
        toolCallId: `workflow:${node.id}`,
        approved,
        status: current.status,
      });

      return approved;
    }

    if (Date.now() >= deadline) {
      await db
        .update(approvals)
        .set({ status: 'expired' })
        .where(and(eq(approvals.id, approval!.id), eq(approvals.status, 'pending')));

      await db.update(runs).set({ status: 'running' }).where(eq(runs.id, context.runId));
      await emit(context, 'approval_resolved', {
        iteration: context.steps,
        toolCallId: `workflow:${node.id}`,
        approved: false,
        status: 'expired',
      });

      return false;
    }

    await new Promise((resume) => setTimeout(resume, APPROVAL_POLL_MS));
  }
}

/**
 * Walk the graph from one node.
 *
 * Returns the output that reached an end node, or null if this path stopped
 * without one (a false branch with nothing after it, or a denied approval).
 */
async function walk(
  graph: WorkflowGraph,
  nodeId: string,
  input: string,
  context: Context,
): Promise<string | null> {
  if (context.steps++ >= MAX_STEPS) {
    throw new Error(`The workflow exceeded ${MAX_STEPS} steps; it may contain a cycle.`);
  }

  const node = graph.nodes.find((entry) => entry.id === nodeId);
  if (!node) return null;

  const label = node.data.label || node.type;

  await emit(context, 'planning', {
    iteration: context.steps,
    message: `${label} (${node.type})`,
  });

  let output = input;
  let branch: string | undefined;

  switch (node.type) {
    case 'agent':
      output = await runAgentNode(node, input, context);
      break;

    case 'tool': {
      // A tool node calls the tool with fixed arguments and no model, which is
      // the point of putting it in a workflow rather than giving it to an agent.
      await emit(context, 'tool_call', {
        iteration: context.steps,
        toolCallId: `workflow:${node.id}`,
        name: node.data.toolName,
        arguments: node.data.toolArguments ?? {},
      });

      const started = Date.now();
      const result = await runToolNode(node, context);

      await emit(context, 'tool_result', {
        iteration: context.steps,
        toolCallId: `workflow:${node.id}`,
        name: node.data.toolName,
        ok: result.ok,
        result: result.ok ? result.output : null,
        error: result.ok ? null : result.output,
        durationMs: Date.now() - started,
      });

      if (!result.ok) throw new Error(result.output);
      output = result.output;
      break;
    }

    case 'condition':
      branch = evaluateCondition(node.data.expression ?? '', input) ? 'true' : 'false';
      break;

    case 'parallel': {
      const branches = outgoing(graph, node.id);
      const results = await Promise.all(
        branches.map((edge) => walk(graph, edge.target, input, context)),
      );

      // Downstream sees every branch's output, labelled.
      output = results
        .map((value, index) => `Branch ${index + 1}:\n${value ?? '(no output)'}`)
        .join('\n\n');

      // The branches already ran to their own ends.
      return output;
    }

    case 'approval': {
      const approved = await awaitApproval(node, input, context);
      if (!approved) return null;
      break;
    }

    case 'end':
      context.outputs.set(node.id, input);
      return input;
  }

  context.outputs.set(node.id, output);

  const next = outgoing(graph, node.id, branch);
  if (next.length === 0) return null;

  // A non-parallel node with several edges follows the first; branching is
  // what `condition` and `parallel` are for.
  for (const edge of next) {
    const result = await walk(graph, edge.target, output, context);
    if (result !== null) return result;
  }

  return null;
}

async function runToolNode(
  node: WorkflowNode,
  context: Context,
): Promise<{ ok: boolean; output: string }> {
  const { getServerEnv } = await import('@agent-os/config');
  const { AGENT_RUNTIME_URL } = getServerEnv();

  try {
    const response = await fetch(`${AGENT_RUNTIME_URL}/tools/execute`, {
      method: 'POST',
      headers: runtimeHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        workspace_id: context.workspaceId,
        run_id: context.runId,
        tool_name: node.data.toolName,
        arguments: node.data.toolArguments ?? {},
      }),
    });

    const payload = (await response.json()) as { ok?: boolean; result?: unknown; error?: string };

    if (!response.ok || payload.ok === false) {
      return { ok: false, output: payload.error ?? `Tool failed (${response.status}).` };
    }

    return {
      ok: true,
      output: typeof payload.result === 'string' ? payload.result : JSON.stringify(payload.result),
    };
  } catch (error) {
    return {
      ok: false,
      output: error instanceof Error ? error.message : 'The agent runtime is unreachable.',
    };
  }
}

/** Execute a saved workflow as a run. */
export async function executeWorkflow(runId: string, workspaceId: string): Promise<void> {
  const db = getDatabase();

  const [run] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.workspaceId, workspaceId)))
    .limit(1);

  if (!run?.workflowId) return;

  const [workflow] = await db
    .select()
    .from(workflows)
    .where(eq(workflows.id, run.workflowId))
    .limit(1);

  const context: Context = {
    runId,
    workspaceId,
    outputs: new Map(),
    seq: 0,
    steps: 0,
  };

  if (!workflow) {
    await emit(context, 'run_failed', { error: 'The workflow no longer exists.', iterations: 0 });
    await db
      .update(runs)
      .set({ status: 'failed', error: 'The workflow no longer exists.', finishedAt: new Date() })
      .where(eq(runs.id, runId));
    return;
  }

  const graph = workflow.graph as WorkflowGraph;

  await db.update(runs).set({ status: 'running', startedAt: new Date() }).where(eq(runs.id, runId));

  await emit(context, 'run_started', {
    agentId: run.agentId,
    model: run.model,
    iteration: 0,
    workflowId: workflow.id,
  });

  try {
    const issues = validateWorkflow(graph);
    if (issues.length > 0) {
      throw new Error(issues.map((issue) => issue.message).join(' '));
    }

    const withIncoming = new Set(graph.edges.map((edge) => edge.target));
    const entries = graph.nodes.filter((node) => !withIncoming.has(node.id));

    // Several entry points run concurrently, like a parallel node at the top.
    const results = await Promise.all(
      entries.map((node) => walk(graph, node.id, run.input, context)),
    );

    const output = results.filter((value): value is string => value !== null).join('\n\n');
    const usage = await childUsage(runId);

    await emit(context, 'run_completed', { output, iterations: context.steps, usage });

    await db
      .update(runs)
      .set({
        status: 'completed',
        output,
        iterations: context.steps,
        finishedAt: new Date(),
        ...usageColumns(usage),
      })
      .where(eq(runs.id, runId));

    await db
      .update(workflows)
      .set({
        lastRunId: runId,
        lastRunAt: new Date(),
        runCount: workflow.runCount + 1,
        updatedAt: new Date(),
      })
      .where(eq(workflows.id, workflow.id));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The workflow failed.';

    await emit(context, 'run_failed', { error: message, iterations: context.steps });
    // A failed workflow still paid for the steps that ran before it failed.
    const usage = await childUsage(runId).catch(() => null);
    await db
      .update(runs)
      .set({
        status: 'failed',
        error: message,
        finishedAt: new Date(),
        ...(usage ? usageColumns(usage) : {}),
      })
      .where(eq(runs.id, runId));
  }
}

function usageColumns(usage: Awaited<ReturnType<typeof childUsage>>) {
  return {
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    estimatedCostUsd: usage.estimatedCostUsd.toFixed(6),
  };
}
