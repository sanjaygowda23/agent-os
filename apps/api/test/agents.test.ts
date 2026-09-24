/**
 * Agent and run routes (roadmap Section 10, Section 3 Phase 1).
 *
 * The runtime itself is covered by services/agent-runtime/tests/test_loop.py.
 * What matters here is that agents, conversations and runs stay inside their
 * workspace, and that run state is readable.
 */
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

suite('agents', () => {
  let app: FastifyInstance;
  let owner: TestUser;
  let outsider: TestUser;
  let workspaceId: string;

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
    owner = await signUp(app);
    outsider = await signUp(app);
    workspaceId = await createWorkspace(app, owner);
  });

  const asOwner = () => ({ cookie: owner.cookie, 'x-workspace-id': workspaceId });

  async function createAgent(name = 'Researcher') {
    const response = await app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: asOwner(),
      payload: {
        name,
        systemPrompt: 'You research things.',
        model: 'openai/gpt-4o-mini',
      },
    });

    expect(response.statusCode).toBe(201);
    return response.json().agent.id as string;
  }

  describe('creation', () => {
    it('creates an agent with model configuration', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: asOwner(),
        payload: {
          name: 'Analyst',
          systemPrompt: 'You compare things.',
          model: 'openai/gpt-4o-mini',
          temperature: 0.2,
          maxIterations: 6,
        },
      });

      expect(response.statusCode).toBe(201);
      const { agent } = response.json();
      expect(agent.name).toBe('Analyst');
      expect(agent.temperature).toBeCloseTo(0.2);
      expect(agent.maxIterations).toBe(6);
      expect(agent.workspaceId).toBe(workspaceId);
    });

    it('rejects a model outside the catalog', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: asOwner(),
        payload: { name: 'Bad', model: 'not/a-real-model' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('unknown_model');
    });

    it('rejects a duplicate name in the same workspace', async () => {
      await createAgent('Twin');
      const response = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: asOwner(),
        payload: { name: 'Twin', model: 'openai/gpt-4o-mini' },
      });

      expect(response.statusCode).toBe(409);
    });

    it('rejects an out-of-range temperature', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/agents',
        headers: asOwner(),
        payload: { name: 'Hot', model: 'openai/gpt-4o-mini', temperature: 5 },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('tenant boundary', () => {
    it('hides agents from another workspace', async () => {
      const agentId = await createAgent();
      const otherWorkspaceId = await createWorkspace(app, outsider, 'Other');

      const response = await app.inject({
        method: 'GET',
        url: `/api/agents/${agentId}`,
        headers: { cookie: outsider.cookie, 'x-workspace-id': otherWorkspaceId },
      });

      expect(response.statusCode).toBe(404);
    });

    it('does not let a non-member scope to the workspace at all', async () => {
      await createAgent();

      const response = await app.inject({
        method: 'GET',
        url: '/api/agents',
        headers: { cookie: outsider.cookie, 'x-workspace-id': workspaceId },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('tool policy (Section 4)', () => {
    it('stores permissions, timeout and retry policy', async () => {
      const agentId = await createAgent();

      const response = await app.inject({
        method: 'PUT',
        url: `/api/agents/${agentId}/tools`,
        headers: asOwner(),
        payload: {
          toolName: 'web_search',
          permissions: { mode: 'read', requiresApproval: false },
          timeoutMs: 15000,
          retryPolicy: { maxAttempts: 3, backoffMs: 250 },
        },
      });

      expect(response.statusCode).toBe(200);
      const { tool } = response.json();
      expect(tool.toolName).toBe('web_search');
      expect(tool.timeoutMs).toBe(15000);
      expect(tool.retryPolicy.maxAttempts).toBe(3);
    });

    it('upserts rather than duplicating a tool', async () => {
      const agentId = await createAgent();
      const payload = {
        toolName: 'web_search',
        permissions: { mode: 'read', requiresApproval: false },
        timeoutMs: 15000,
        retryPolicy: { maxAttempts: 1, backoffMs: 500 },
      };

      await app.inject({
        method: 'PUT',
        url: `/api/agents/${agentId}/tools`,
        headers: asOwner(),
        payload,
      });
      await app.inject({
        method: 'PUT',
        url: `/api/agents/${agentId}/tools`,
        headers: asOwner(),
        payload: { ...payload, timeoutMs: 30000 },
      });

      const detail = await app.inject({
        method: 'GET',
        url: `/api/agents/${agentId}`,
        headers: asOwner(),
      });

      const { tools } = detail.json();
      expect(tools).toHaveLength(1);
      expect(tools[0].timeoutMs).toBe(30000);
    });

    it('rejects a timeout below the allowed floor', async () => {
      const agentId = await createAgent();

      const response = await app.inject({
        method: 'PUT',
        url: `/api/agents/${agentId}/tools`,
        headers: asOwner(),
        payload: { toolName: 'x', timeoutMs: 10 },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('conversations', () => {
    it('refuses an agent from another workspace', async () => {
      const agentId = await createAgent();
      const otherWorkspaceId = await createWorkspace(app, outsider, 'Other');

      const response = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        headers: { cookie: outsider.cookie, 'x-workspace-id': otherWorkspaceId },
        payload: { agentId },
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('agent_not_found');
    });

    it('starts empty', async () => {
      const agentId = await createAgent();

      const created = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        headers: asOwner(),
        payload: { agentId, title: 'First' },
      });

      const conversationId = created.json().conversation.id;
      const detail = await app.inject({
        method: 'GET',
        url: `/api/conversations/${conversationId}`,
        headers: asOwner(),
      });

      expect(detail.statusCode).toBe(200);
      expect(detail.json().messages).toEqual([]);
    });
  });

  describe('runs', () => {
    it('returns 404 for a run in another workspace', async () => {
      const otherWorkspaceId = await createWorkspace(app, outsider, 'Other');

      const response = await app.inject({
        method: 'GET',
        url: '/api/runs/00000000-0000-0000-0000-000000000000',
        headers: { cookie: outsider.cookie, 'x-workspace-id': otherWorkspaceId },
      });

      expect(response.statusCode).toBe(404);
    });

    it('lists nothing for a fresh workspace', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/runs',
        headers: asOwner(),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().runs).toEqual([]);
    });

    it('refuses to cancel a run that does not exist', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/runs/00000000-0000-0000-0000-000000000000/cancel',
        headers: asOwner(),
      });

      expect(response.statusCode).toBe(404);
    });
  });
});
