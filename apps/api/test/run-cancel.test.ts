/**
 * Cancelling a run, including one paused for a human approval.
 *
 * The runtime is replaced by a small HTTP stub that answers the cancel call,
 * so these tests need the test database but no Python runtime.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  applyTestEnv,
  createWorkspace,
  hasDatabase,
  migrateTestDatabase,
  signUp,
  truncateAll,
  type TestUser,
} from './helpers.js';

applyTestEnv();

const suite = hasDatabase ? describe : describe.skip;

suite('run cancellation', () => {
  let app: FastifyInstance;
  let runtime: Server;
  /** What the stub runtime answers to POST /runs/:id/cancel. */
  let runtimeKnowsRun = true;
  const cancelCalls: string[] = [];

  let owner: TestUser;
  let workspaceId: string;
  let agentId: string;

  beforeAll(async () => {
    runtime = createServer((request, response) => {
      const match = request.url?.match(/^\/runs\/([^/]+)\/cancel$/);
      if (request.method === 'POST' && match) {
        cancelCalls.push(match[1]!);
        response.writeHead(runtimeKnowsRun ? 200 : 404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ cancelled: runtimeKnowsRun }));
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((ready) => runtime.listen(0, '127.0.0.1', ready));
    const { port } = runtime.address() as AddressInfo;
    // Read once and cached by the API, so it must be set before the app loads.
    process.env.AGENT_RUNTIME_URL = `http://127.0.0.1:${port}`;

    await migrateTestDatabase();
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((closed) => runtime?.close(closed));
    const { closeDatabase } = await import('@agent-os/database');
    await closeDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    runtimeKnowsRun = true;
    cancelCalls.length = 0;
    owner = await signUp(app);
    workspaceId = await createWorkspace(app, owner);

    const response = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: asOwner(),
      payload: { name: 'Mailer', systemPrompt: 'You send mail.', model: 'openai/gpt-4o-mini' },
    });
    expect(response.statusCode).toBe(201);
    agentId = response.json().agent.id;
  });

  const asOwner = () => ({ cookie: owner.cookie, 'x-workspace-id': workspaceId });

  /** A run paused at a gated tool call, as the runtime leaves it. */
  async function pausedRun(options: { workflowId?: string } = {}) {
    const { approvals, getDatabase, runs } = await import('@agent-os/database');
    const db = getDatabase();

    const [run] = await db
      .insert(runs)
      .values({
        workspaceId,
        agentId,
        model: 'openai/gpt-4o-mini',
        input: 'email the team',
        status: 'awaiting_approval',
        workflowId: options.workflowId ?? null,
      })
      .returning({ id: runs.id });

    const [approval] = await db
      .insert(approvals)
      .values({
        workspaceId,
        runId: run!.id,
        toolCallId: 'call-1',
        toolName: 'send_email',
        arguments: {},
        expiresAt: new Date(Date.now() + 15 * 60_000),
      })
      .returning({ id: approvals.id });

    return { runId: run!.id, approvalId: approval!.id };
  }

  async function approvalStatus(approvalId: string) {
    const { approvals, eq, getDatabase } = await import('@agent-os/database');
    const [row] = await getDatabase()
      .select({ status: approvals.status })
      .from(approvals)
      .where(eq(approvals.id, approvalId));
    return row?.status;
  }

  async function runStatus(runId: string) {
    const { eq, getDatabase, runs } = await import('@agent-os/database');
    const [row] = await getDatabase()
      .select({ status: runs.status })
      .from(runs)
      .where(eq(runs.id, runId));
    return row?.status;
  }

  it('cancels a run that is waiting for approval', async () => {
    const { runId, approvalId } = await pausedRun();

    const response = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/cancel`,
      headers: asOwner(),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ runId, cancelling: true });
    expect(cancelCalls).toEqual([runId]);
    // Nobody can approve it any more, and it leaves the pending list.
    expect(await approvalStatus(approvalId)).toBe('cancelled');
  });

  it('a cancelled approval can no longer be decided', async () => {
    const { runId, approvalId } = await pausedRun();
    await app.inject({ method: 'POST', url: `/api/runs/${runId}/cancel`, headers: asOwner() });

    const decide = await app.inject({
      method: 'POST',
      url: `/api/approvals/${approvalId}`,
      headers: asOwner(),
      payload: { approved: true },
    });

    expect(decide.statusCode).toBe(409);
  });

  it('marks the run cancelled itself when the runtime no longer has it', async () => {
    runtimeKnowsRun = false;
    const { runId } = await pausedRun();

    const response = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/cancel`,
      headers: asOwner(),
    });

    expect(response.statusCode).toBe(200);
    expect(await runStatus(runId)).toBe('cancelled');
  });

  it('refuses a workflow paused for approval, and leaves its approval open', async () => {
    const { getDatabase, workflows } = await import('@agent-os/database');
    const [workflow] = await getDatabase()
      .insert(workflows)
      .values({ workspaceId, name: 'Weekly report', graph: { nodes: [], edges: [] } })
      .returning({ id: workflows.id });

    const { runId, approvalId } = await pausedRun({ workflowId: workflow!.id });

    const response = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/cancel`,
      headers: asOwner(),
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('workflow_awaiting_approval');
    expect(cancelCalls).toEqual([]);
    expect(await approvalStatus(approvalId)).toBe('pending');
  });

  it('still refuses a run that has finished', async () => {
    const { eq, getDatabase, runs } = await import('@agent-os/database');
    const { runId } = await pausedRun();
    await getDatabase().update(runs).set({ status: 'completed' }).where(eq(runs.id, runId));

    const response = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/cancel`,
      headers: asOwner(),
    });

    expect(response.statusCode).toBe(409);
  });
});
