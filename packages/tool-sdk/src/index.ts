/**
 * The tool abstraction, TypeScript side (roadmap Section 4).
 *
 * > Use one abstraction for native tools, MCP tools and future plugins. Each
 * > tool should expose a name, description, JSON Schema, executor,
 * > permissions, timeout and retry policy.
 *
 * Tools *execute* in `services/agent-runtime` (Section 9 puts `tools/` there,
 * and code execution needs a Docker host next to the runtime). What lives here
 * is the half the Node side needs: the descriptor a tool advertises itself
 * with, and the policy an operator attaches to it per agent.
 *
 * Section 9 lists this package; ADR 0006 explains the same split for
 * `packages/llm`.
 */
import {
  retryPolicySchema,
  toolPermissionsSchema,
  type RetryPolicy,
  type ToolMode,
  type ToolPermissions,
} from '@agent-os/types';
import { z } from 'zod';

/**
 * A tool as the runtime advertises it, from `GET /tools`.
 *
 * The `default*` fields are the tool author's declaration. An operator stores
 * their own policy per agent in `agent_tools`; the runtime refuses any policy
 * that would loosen the declared mode.
 */
export const toolDescriptorSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  /** JSON Schema for the tool's input, passed straight to the model. */
  inputSchema: z.record(z.unknown()),
  defaultPermissions: toolPermissionsSchema,
  defaultTimeoutMs: z.number().int().positive(),
  defaultRetryPolicy: retryPolicySchema,
  /** "mcp" for a tool discovered on an MCP server; absent means native. */
  source: z.enum(['native', 'mcp']).default('native'),
  serverSlug: z.string().optional(),
  serverName: z.string().optional(),
});

export type ToolDescriptor = z.infer<typeof toolDescriptorSchema>;

export const toolCatalogSchema = z.object({
  tools: z.array(toolDescriptorSchema),
});

export type ToolCatalog = z.infer<typeof toolCatalogSchema>;

/** The policy an operator has attached to a tool for one agent. */
export interface ToolAssignment {
  toolName: string;
  enabled: boolean;
  permissions: ToolPermissions;
  timeoutMs: number;
  retryPolicy: RetryPolicy;
}

/** A tool's own defaults, as an assignment ready to be saved. */
export function assignmentFromDescriptor(descriptor: ToolDescriptor): ToolAssignment {
  return {
    toolName: descriptor.name,
    enabled: true,
    permissions: descriptor.defaultPermissions,
    timeoutMs: descriptor.defaultTimeoutMs,
    retryPolicy: descriptor.defaultRetryPolicy,
  };
}

/**
 * Whether a proposed policy is allowed for a tool.
 *
 * Section 7 separates read from destructive/write operations. An operator may
 * tighten a tool — mark a read tool as needing approval — but may not declare
 * a write tool read-only and slip it past a read-only policy. The runtime
 * enforces the same rule in `tools/registry.py`; this mirror exists so the UI
 * can refuse the change before it is saved.
 */
export function isPolicyAllowed(
  descriptor: ToolDescriptor,
  proposed: Pick<ToolAssignment, 'permissions'>,
): { allowed: boolean; reason?: string } {
  if (descriptor.defaultPermissions.mode === 'write' && proposed.permissions.mode === 'read') {
    return {
      allowed: false,
      reason: `${descriptor.name} performs writes and cannot be marked read-only.`,
    };
  }

  return { allowed: true };
}

/** True when a tool touches the outside world in a way Section 7 calls write. */
export function isWriteTool(descriptor: ToolDescriptor): boolean {
  return descriptor.defaultPermissions.mode === 'write';
}

export function describeMode(mode: ToolMode): string {
  return mode === 'write' ? 'Writes or acts' : 'Read only';
}

/** True when the tool comes from an external MCP server rather than the runtime. */
export function isMcpTool(descriptor: ToolDescriptor): boolean {
  return descriptor.source === 'mcp';
}
