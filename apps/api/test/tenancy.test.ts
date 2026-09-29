/**
 * The tenant boundary, attacked from the inside.
 *
 * The other suites check that a stranger's *workspace header* is refused. The
 * harder case is a real member of workspace B, sending B's own valid header,
 * naming workspace A's ids. The scope plugin accepts that request - B is who
 * they say they are - so every route has to scope its own query, and these
 * tests are what notices when one does not.
 *
 * Each case here was a real finding:
 * - deletes answered 204 for another tenant's id (nothing was deleted, but
 *   the caller was told it had been);
 * - deleting a task removed its schedule before checking the task was the
 *   caller's, so B could stop A's automation;
 * - a memory accepted another workspace's agent id;
 * - /internal/approvals had no token check at all.
 */
import type { FastifyInstance } from 'fastify';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  applyTestEnv,
  createWorkspace,
  hasDatabase,
  migrateTestDatabase,
  signUp,
  TEST_DATA_DIR,
  truncateAll,
  type TestUser,
} from './helpers.js';

applyTestEnv();
const INTERNAL_TOKEN = 'tenancy-test-internal-token';
process.env.INTERNAL_API_TOKEN = INTERNAL_TOKEN;

const suite = hasDatabase ? describe : describe.skip;

suite('tenant boundary', () => {
  let app: FastifyInstance;
  let alice: TestUser;
  let bob: TestUser;
  let aliceWs: string;
  let bobWs: string;

  beforeAll(async () => {
    await migrateTestDatabase();
    const { buildApp } = await import('../src/app.js');
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    const { closeDatabase } = await import('@agent-os/database');
    await closeDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    alice = await signUp(app);
    bob = await signUp(app);
    aliceWs = await createWorkspace(app, alice, 'Alice Co');
    bobWs = await createWorkspace(app, bob, 'Bob Co');
  });

  const asAlice = () => ({ cookie: alice.cookie, 'x-workspace-id': aliceWs });
  const asBob = () => ({ cookie: bob.cookie, 'x-workspace-id': bobWs });

  async function aliceAgent(): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: asAlice(),
      payload: { name: 'Private', model: 'openai/gpt-4o-mini' },
    });
    expect(response.statusCode).toBe(201);
    return response.json().agent.id as string;
  }

  describe('deleting another workspace’s data', () => {
    it('answers 404 for an agent and leaves it in place', async () => {
      const agentId = await aliceAgent();

      const attempt = await app.inject({
        method: 'DELETE',
        url: `/api/agents/${agentId}`,
        headers: asBob(),
      });
      expect(attempt.statusCode).toBe(404);

      const still = await app.inject({
        method: 'GET',
        url: `/api/agents/${agentId}`,
        headers: asAlice(),
      });
      expect(still.statusCode).toBe(200);
    });

    it('answers 404 for a conversation and a workflow', async () => {
      const agentId = await aliceAgent();
      const conversation = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        headers: asAlice(),
        payload: { agentId, title: 'Private' },
      });
      const workflow = await app.inject({
        method: 'POST',
        url: '/api/workflows',
        headers: asAlice(),
        payload: { name: 'Private flow' },
      });

      for (const url of [
        `/api/conversations/${conversation.json().conversation.id}`,
        `/api/workflows/${workflow.json().workflow.id}`,
      ]) {
        const attempt = await app.inject({ method: 'DELETE', url, headers: asBob() });
        expect(attempt.statusCode, url).toBe(404);
      }
    });

    it('does not touch the schedule of another workspace’s task', async () => {
      const agentId = await aliceAgent();
      const created = await app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: asAlice(),
        payload: {
          agentId,
          name: 'Nightly',
          kind: 'scheduled',
          cronExpression: '0 2 * * *',
          input: 'report',
        },
      });
      // Scheduling needs Redis; without it the task cannot be created and
      // there is no schedule to protect.
      if (created.statusCode !== 201) return;
      const taskId = created.json().task.id as string;

      const attempt = await app.inject({
        method: 'DELETE',
        url: `/api/tasks/${taskId}`,
        headers: asBob(),
      });
      expect(attempt.statusCode).toBe(404);

      const { getScheduleQueue, scheduleJobId } =
        await import('../src/services/queue-definitions.js');
      // By listing, not getJobScheduler: that returns a placeholder object for
      // a name containing ':' even once the scheduler is gone.
      const scheduled = async () =>
        (await getScheduleQueue().getJobSchedulers()).some(
          (scheduler) => scheduler.key === scheduleJobId(taskId),
        );
      expect(await scheduled()).toBe(true);

      // And the owner's own delete does remove it - the half that never worked.
      await app.inject({ method: 'DELETE', url: `/api/tasks/${taskId}`, headers: asAlice() });
      expect(await scheduled()).toBe(false);
    });

    it('replaces a schedule when its cron changes, instead of adding a second', async () => {
      const agentId = await aliceAgent();
      const created = await app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: asAlice(),
        payload: {
          agentId,
          name: 'Morning',
          kind: 'scheduled',
          cronExpression: '0 9 * * *',
          input: 'report',
        },
      });
      if (created.statusCode !== 201) return;
      const taskId = created.json().task.id as string;

      await app.inject({
        method: 'PATCH',
        url: `/api/tasks/${taskId}`,
        headers: asAlice(),
        payload: { cronExpression: '30 17 * * *' },
      });

      const { getScheduleQueue } = await import('../src/services/queue-definitions.js');
      const queue = getScheduleQueue();
      const pending = (await queue.getDelayed()).filter((job) => job.data?.taskId === taskId);
      const schedulers = (await queue.getJobSchedulers()).filter((scheduler) =>
        scheduler.key.includes(taskId),
      );

      // One schedule and one pending firing, on the new cron - not one for each.
      expect(pending).toHaveLength(1);
      expect(schedulers).toHaveLength(1);
      // The pattern, not the next firing's clock time: cron is read in the
      // server's zone, so that time depends on where the tests run.
      expect(schedulers[0]!.pattern).toBe('30 17 * * *');

      await app.inject({ method: 'DELETE', url: `/api/tasks/${taskId}`, headers: asAlice() });
    });

    it('still deletes the caller’s own agent, and says 404 the second time', async () => {
      const agentId = await aliceAgent();
      const first = await app.inject({
        method: 'DELETE',
        url: `/api/agents/${agentId}`,
        headers: asAlice(),
      });
      const second = await app.inject({
        method: 'DELETE',
        url: `/api/agents/${agentId}`,
        headers: asAlice(),
      });
      expect(first.statusCode).toBe(204);
      expect(second.statusCode).toBe(404);
    });
  });

  it('refuses a memory that names another workspace’s agent', async () => {
    const agentId = await aliceAgent();

    const response = await app.inject({
      method: 'POST',
      url: '/api/memories',
      headers: asBob(),
      payload: { content: 'planted', agentId },
    });

    // Refused before the embedding call, so no embedding service is needed.
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('agent_not_found');
  });

  it('does not store another workspace’s agent in a workflow step', async () => {
    const aliceAgentId = await aliceAgent();
    const bobAgent = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: asBob(),
      payload: { name: 'Own', model: 'openai/gpt-4o-mini' },
    });
    const bobAgentId = bobAgent.json().agent.id as string;

    const step = (id: string, agentId: string) => ({
      id,
      type: 'agent',
      position: { x: 0, y: 0 },
      data: { label: id, agentId, prompt: 'x' },
    });
    const created = await app.inject({
      method: 'POST',
      url: '/api/workflows',
      headers: asBob(),
      payload: {
        name: 'Borrowed',
        graph: {
          nodes: [
            step('foreign', aliceAgentId),
            step('own', bobAgentId),
            { id: 'end', type: 'end', position: { x: 0, y: 99 }, data: { label: 'end' } },
          ],
          edges: [
            { id: 'a', source: 'foreign', target: 'own' },
            { id: 'b', source: 'own', target: 'end' },
          ],
        },
      },
    });
    expect(created.statusCode).toBe(201);

    const saved = await app.inject({
      method: 'GET',
      url: `/api/workflows/${created.json().workflow.id}`,
      headers: asBob(),
    });
    const nodes = saved.json().workflow.graph.nodes as {
      id: string;
      data: { agentId?: string | null };
    }[];

    expect(nodes.find((node) => node.id === 'foreign')!.data.agentId ?? null).toBeNull();
    expect(nodes.find((node) => node.id === 'own')!.data.agentId).toBe(bobAgentId);
    // The editor shows why, and Run stays blocked until an agent is chosen.
    expect(
      (saved.json().issues as { nodeId: string | null; message: string }[]).some(
        (issue) => issue.nodeId === 'foreign' && /choose an agent/i.test(issue.message),
      ),
    ).toBe(true);
  });

  describe('deleting a workspace', () => {
    it('takes its files and its task schedules with it', async () => {
      const agentId = await aliceAgent();
      const created = await app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: asAlice(),
        payload: {
          agentId,
          name: 'Nightly',
          kind: 'scheduled',
          cronExpression: '0 3 * * *',
          input: 'x',
        },
      });
      const taskId = created.statusCode === 201 ? (created.json().task.id as string) : null;

      // A file where the local backend keeps this workspace's area.
      const root = join(TEST_DATA_DIR, aliceWs);
      mkdirSync(join(root, 'uploads'), { recursive: true });
      writeFileSync(join(root, 'uploads', 'notes.txt'), 'hello');

      const response = await app.inject({
        method: 'DELETE',
        url: '/api/workspaces/current',
        headers: asAlice(),
      });
      expect(response.statusCode).toBe(204);

      // Without the workspace header: it now names a workspace that is gone.
      const after = await app.inject({
        method: 'GET',
        url: '/api/workspaces',
        headers: { cookie: alice.cookie },
      });
      expect(after.json().workspaces.some((w: { id: string }) => w.id === aliceWs)).toBe(false);
      expect(existsSync(root)).toBe(false);

      if (taskId) {
        const { getScheduleQueue, scheduleJobId } =
          await import('../src/services/queue-definitions.js');
        const schedulers = await getScheduleQueue().getJobSchedulers();
        expect(schedulers.some((s) => s.key === scheduleJobId(taskId))).toBe(false);
      }
    });

    it('is refused to an admin who is not the owner, and touches nothing', async () => {
      await app.inject({
        method: 'POST',
        url: '/api/workspaces/current/members',
        headers: asAlice(),
        payload: { email: bob.email, role: 'admin' },
      });
      const root = join(TEST_DATA_DIR, aliceWs);
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, 'keep.txt'), 'keep');

      const response = await app.inject({
        method: 'DELETE',
        url: '/api/workspaces/current',
        headers: { cookie: bob.cookie, 'x-workspace-id': aliceWs },
      });

      expect(response.statusCode).toBe(403);
      expect(existsSync(join(root, 'keep.txt'))).toBe(true);
    });
  });

  describe('internal approval routes', () => {
    const probe = '00000000-0000-0000-0000-000000000000';

    it.each([
      ['GET', `/internal/approvals/${probe}`],
      ['POST', `/internal/approvals/${probe}/expire`],
      ['POST', '/internal/approvals'],
    ] as const)('%s %s needs the internal token', async (method, url) => {
      const response = await app.inject({
        method,
        url,
        payload: method === 'POST' ? {} : undefined,
      });
      expect(response.statusCode).toBe(401);
    });

    it('accepts the runtime’s token', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/internal/approvals/${probe}`,
        headers: { 'x-internal-token': INTERNAL_TOKEN },
      });
      // Past the guard, the route runs and simply finds nothing.
      expect(response.statusCode).toBe(404);
    });
  });
});
