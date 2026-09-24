/**
 * Role ranking used by requireRole (roadmap Section 10: workspace_members
 * "membership and roles").
 */
import { roleAtLeast, WORKSPACE_ROLES, workspaceRoleSchema } from '@agent-os/types';
import { describe, expect, it } from 'vitest';

describe('workspace roles', () => {
  it('matches the roles allowed by the workspace_members CHECK constraint', () => {
    expect([...WORKSPACE_ROLES]).toEqual(['owner', 'admin', 'member', 'viewer']);
  });

  it('rejects unknown roles', () => {
    expect(workspaceRoleSchema.safeParse('superuser').success).toBe(false);
  });

  it('treats a role as satisfying itself', () => {
    for (const role of WORKSPACE_ROLES) {
      expect(roleAtLeast(role, role)).toBe(true);
    }
  });

  it('ranks owner above admin above member above viewer', () => {
    expect(roleAtLeast('owner', 'admin')).toBe(true);
    expect(roleAtLeast('admin', 'member')).toBe(true);
    expect(roleAtLeast('member', 'viewer')).toBe(true);
  });

  it('does not let a lower role satisfy a higher one', () => {
    expect(roleAtLeast('viewer', 'member')).toBe(false);
    expect(roleAtLeast('member', 'admin')).toBe(false);
    expect(roleAtLeast('admin', 'owner')).toBe(false);
  });
});
