/**
 * Foundation integration tests (roadmap Section 16.1).
 *
 * The point of these is the multi-tenant boundary from Section 10: a user must
 * not be able to reach a workspace they are not a member of.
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

suite('workspaces', () => {
  let app: FastifyInstance;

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
  });

  describe('authentication', () => {
    it('rejects anonymous listing', async () => {
      const response = await app.inject({ method: 'GET', url: '/api/workspaces' });
      expect(response.statusCode).toBe(401);
    });

    it('returns an empty list for a new user', async () => {
      const user = await signUp(app);
      const response = await app.inject({
        method: 'GET',
        url: '/api/workspaces',
        headers: { cookie: user.cookie },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().workspaces).toEqual([]);
    });
  });

  describe('creation', () => {
    it('makes the creator an owner member', async () => {
      const user = await signUp(app);
      const response = await app.inject({
        method: 'POST',
        url: '/api/workspaces',
        headers: { cookie: user.cookie },
        payload: { name: 'Acme Research' },
      });

      expect(response.statusCode).toBe(201);
      const { workspace } = response.json();
      expect(workspace.name).toBe('Acme Research');
      expect(workspace.slug).toBe('acme-research');
      expect(workspace.role).toBe('owner');
    });

    it('rejects an empty name', async () => {
      const user = await signUp(app);
      const response = await app.inject({
        method: 'POST',
        url: '/api/workspaces',
        headers: { cookie: user.cookie },
        payload: { name: '' },
      });

      expect(response.statusCode).toBe(400);
    });

    it('does not collide slugs across users', async () => {
      const first = await signUp(app);
      const second = await signUp(app);

      const a = await app.inject({
        method: 'POST',
        url: '/api/workspaces',
        headers: { cookie: first.cookie },
        payload: { name: 'Shared Name' },
      });
      const b = await app.inject({
        method: 'POST',
        url: '/api/workspaces',
        headers: { cookie: second.cookie },
        payload: { name: 'Shared Name' },
      });

      expect(a.json().workspace.slug).toBe('shared-name');
      expect(b.json().workspace.slug).toBe('shared-name-2');
    });
  });

  describe('tenant boundary', () => {
    let owner: TestUser;
    let outsider: TestUser;
    let workspaceId: string;

    beforeEach(async () => {
      owner = await signUp(app);
      outsider = await signUp(app);
      workspaceId = await createWorkspace(app, owner);
    });

    it('resolves the active workspace for a member', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/workspaces/current',
        headers: { cookie: owner.cookie, 'x-workspace-id': workspaceId },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().workspace.id).toBe(workspaceId);
      expect(response.json().workspace.role).toBe('owner');
    });

    it('hides the workspace from a non-member', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/workspaces/current',
        headers: { cookie: outsider.cookie, 'x-workspace-id': workspaceId },
      });

      // 404, not 403 - existence is tenant information.
      expect(response.statusCode).toBe(404);
    });

    it('requires the workspace header on scoped routes', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/workspaces/current',
        headers: { cookie: owner.cookie },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('workspace_required');
    });

    it('rejects a malformed workspace header', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/workspaces/current',
        headers: { cookie: owner.cookie, 'x-workspace-id': 'not-a-uuid' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('invalid_workspace');
    });

    it('does not list another user\'s workspace', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/workspaces',
        headers: { cookie: outsider.cookie },
      });

      expect(response.json().workspaces).toEqual([]);
    });
  });

  describe('members', () => {
    let owner: TestUser;
    let invitee: TestUser;
    let workspaceId: string;

    beforeEach(async () => {
      owner = await signUp(app);
      invitee = await signUp(app);
      workspaceId = await createWorkspace(app, owner);
    });

    it('adds an existing user and grants them access', async () => {
      const added = await app.inject({
        method: 'POST',
        url: '/api/workspaces/current/members',
        headers: { cookie: owner.cookie, 'x-workspace-id': workspaceId },
        payload: { email: invitee.email, role: 'member' },
      });

      expect(added.statusCode).toBe(201);

      const seen = await app.inject({
        method: 'GET',
        url: '/api/workspaces/current',
        headers: { cookie: invitee.cookie, 'x-workspace-id': workspaceId },
      });

      expect(seen.statusCode).toBe(200);
      expect(seen.json().workspace.role).toBe('member');
    });

    it('stops a member from adding other members', async () => {
      await app.inject({
        method: 'POST',
        url: '/api/workspaces/current/members',
        headers: { cookie: owner.cookie, 'x-workspace-id': workspaceId },
        payload: { email: invitee.email, role: 'member' },
      });

      const third = await signUp(app);
      const response = await app.inject({
        method: 'POST',
        url: '/api/workspaces/current/members',
        headers: { cookie: invitee.cookie, 'x-workspace-id': workspaceId },
        payload: { email: third.email, role: 'member' },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('insufficient_role');
    });

    it('rejects an unknown email', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/workspaces/current/members',
        headers: { cookie: owner.cookie, 'x-workspace-id': workspaceId },
        payload: { email: 'nobody@example.test', role: 'member' },
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('user_not_found');
    });

    it('refuses to change the owner role', async () => {
      const members = await app.inject({
        method: 'GET',
        url: '/api/workspaces/current/members',
        headers: { cookie: owner.cookie, 'x-workspace-id': workspaceId },
      });

      const ownerMember = members
        .json()
        .members.find((member: { role: string }) => member.role === 'owner');

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/workspaces/current/members/${ownerMember.id}`,
        headers: { cookie: owner.cookie, 'x-workspace-id': workspaceId },
        payload: { role: 'viewer' },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('owner_immutable');
    });
  });
});
