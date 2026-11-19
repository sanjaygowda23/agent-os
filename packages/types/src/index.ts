/**
 * Types shared by apps/web, apps/api and (later) apps/worker.
 *
 * Step 1 (Foundation) scope: the Section 10 tables that exist so far —
 * users, workspaces, workspace_members.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Workspace roles (Section 10: workspace_members - "membership and roles")
// ---------------------------------------------------------------------------

export const WORKSPACE_ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLES);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

/**
 * Role ranking used for permission checks. Higher rank implies every
 * capability of the ranks below it.
 */
const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 0,
  member: 1,
  admin: 2,
  owner: 3,
};

export function roleAtLeast(actual: WorkspaceRole, required: WorkspaceRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  createdAt: Date;
  updatedAt: Date;
}

/** A workspace as returned to the current user, with their own role attached. */
export interface WorkspaceWithRole extends Workspace {
  role: WorkspaceRole;
}

export interface WorkspaceMemberWithUser extends WorkspaceMember {
  user: Pick<User, 'id' | 'email' | 'name' | 'image'>;
}

// ---------------------------------------------------------------------------
// Request payloads
// ---------------------------------------------------------------------------

export const slugSchema = z
  .string()
  .min(2)
  .max(63)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, numbers and hyphens');

export const createWorkspaceSchema = z.object({
  name: z.string().min(1).max(120),
  slug: slugSchema.optional(),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = z.object({
  name: z.string().min(1).max(120),
});
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export const addMemberSchema = z.object({
  email: z.string().email(),
  role: workspaceRoleSchema.exclude(['owner']).default('member'),
});
export type AddMemberInput = z.infer<typeof addMemberSchema>;

export const updateMemberSchema = z.object({
  role: workspaceRoleSchema.exclude(['owner']),
});
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

// ---------------------------------------------------------------------------
// API envelope
// ---------------------------------------------------------------------------

export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/** Header carrying the active workspace on every workspace-scoped request. */
export const WORKSPACE_HEADER = 'x-workspace-id';

// ===========================================================================
// Step 2 - Agent runtime (Section 3 Phase 1, Section 5, Section 10)
// ===========================================================================

// ---------------------------------------------------------------------------
// agents
// ---------------------------------------------------------------------------

/** Section 3 Phase 6 names researcher, coder, analyst and reviewer. */
export const AGENT_ROLES = [
  'supervisor',
  'researcher',
  'coder',
  'analyst',
  'reviewer',
  'custom',
] as const;
export const agentRoleSchema = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof agentRoleSchema>;

export interface Agent {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  systemPrompt: string;
  model: string;
  temperature: number;
  maxTokens: number | null;
  /** Upper bound on Section 5 loop iterations. */
  maxIterations: number;
  role: AgentRole;
  /** Section 6: only a delegating agent gets the `delegate` tool. */
  canDelegate: boolean;
  maxDelegationDepth: number;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const createAgentSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  systemPrompt: z.string().max(20000).default(''),
  model: z.string().min(1),
  temperature: z.number().min(0).max(2).default(0.7),
  // A floor, not just "positive": an agent saved with 1 had every reply cut
  // off before a single word or tool call, and OpenAI rejects that with a 400.
  maxTokens: z.number().int().min(256).max(200000).nullable().default(null),
  maxIterations: z.number().int().min(1).max(50).default(10),
  role: agentRoleSchema.default('custom'),
  canDelegate: z.boolean().default(false),
  maxDelegationDepth: z.number().int().min(1).max(5).default(2),
});
export type CreateAgentInput = z.infer<typeof createAgentSchema>;

export const updateAgentSchema = createAgentSchema.partial();
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>;

// ---------------------------------------------------------------------------
// agent_tools - the Section 4 per-tool policy
// ---------------------------------------------------------------------------

/**
 * Section 7: "Separate read operations from destructive/write operations."
 */
export const TOOL_MODES = ['read', 'write'] as const;
export const toolModeSchema = z.enum(TOOL_MODES);
export type ToolMode = z.infer<typeof toolModeSchema>;

export const toolPermissionsSchema = z.object({
  mode: toolModeSchema.default('read'),
  /** Section 7: require approval for sensitive actions. Honoured in Step 8. */
  requiresApproval: z.boolean().default(false),
});
export type ToolPermissions = z.infer<typeof toolPermissionsSchema>;

export const retryPolicySchema = z.object({
  maxAttempts: z.number().int().min(1).max(5).default(1),
  backoffMs: z.number().int().min(0).max(30000).default(500),
});
export type RetryPolicy = z.infer<typeof retryPolicySchema>;

export interface AgentTool {
  id: string;
  workspaceId: string;
  agentId: string;
  toolName: string;
  enabled: boolean;
  permissions: ToolPermissions;
  timeoutMs: number;
  retryPolicy: RetryPolicy;
  createdAt: Date;
  updatedAt: Date;
}

export const upsertAgentToolSchema = z.object({
  toolName: z.string().min(1).max(120),
  enabled: z.boolean().default(true),
  permissions: toolPermissionsSchema.default({ mode: 'read', requiresApproval: false }),
  timeoutMs: z.number().int().min(1000).max(300000).default(30000),
  retryPolicy: retryPolicySchema.default({ maxAttempts: 1, backoffMs: 500 }),
});
export type UpsertAgentToolInput = z.infer<typeof upsertAgentToolSchema>;

// ---------------------------------------------------------------------------
// conversations and messages
// ---------------------------------------------------------------------------

export interface Conversation {
  id: string;
  workspaceId: string;
  agentId: string;
  title: string;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const MESSAGE_ROLES = ['system', 'user', 'assistant', 'tool'] as const;
export const messageRoleSchema = z.enum(MESSAGE_ROLES);
export type MessageRole = z.infer<typeof messageRoleSchema>;

/** A tool call as requested by the model. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /**
   * Opaque gateway data the runtime stores and replays verbatim on the next
   * turn (Google attaches a `thought_signature` and rejects the follow-up
   * without it). Named as the runtime serialises it; nothing here reads it.
   */
  extra_content?: Record<string, unknown> | null;
}

export interface Message {
  id: string;
  workspaceId: string;
  conversationId: string;
  runId: string | null;
  role: MessageRole;
  content: string;
  toolCalls: ToolCall[] | null;
  toolCallId: string | null;
  toolName: string | null;
  createdAt: Date;
}

export const createConversationSchema = z.object({
  agentId: z.string().uuid(),
  title: z.string().min(1).max(200).optional(),
});
export type CreateConversationInput = z.infer<typeof createConversationSchema>;

// ---------------------------------------------------------------------------
// runs
// ---------------------------------------------------------------------------

export const RUN_STATUSES = [
  'queued',
  'running',
  // Paused on a human decision (Section 7). Distinct from 'running' so a
  // waiting run reads as waiting rather than as stuck.
  'awaiting_approval',
  'completed',
  'failed',
  'cancelled',
] as const;
export const runStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof runStatusSchema>;

export function isTerminalStatus(status: RunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

export interface RunUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Phase 1: estimated cost, priced from the model catalog. */
  estimatedCostUsd: number;
}

export interface Run extends RunUsage {
  id: string;
  workspaceId: string;
  agentId: string;
  conversationId: string | null;
  status: RunStatus;
  model: string;
  input: string;
  output: string | null;
  error: string | null;
  iterations: number;
  /** Set when this run was spawned by a supervisor (Section 3 Phase 6). */
  parentRunId: string | null;
  depth: number;
  createdBy: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export const startRunSchema = z.object({
  agentId: z.string().uuid(),
  conversationId: z.string().uuid().optional(),
  message: z.string().min(1).max(100000),
});
export type StartRunInput = z.infer<typeof startRunSchema>;

// ---------------------------------------------------------------------------
// run_events - the Section 12 live execution timeline
// ---------------------------------------------------------------------------

export const RUN_EVENT_TYPES = [
  'run_started',
  'planning',
  'message_delta',
  'message_completed',
  'tool_call',
  'tool_result',
  'approval_requested',
  'approval_resolved',
  'usage',
  'delegation_started',
  'delegation_completed',
  'run_completed',
  'run_failed',
  'run_cancelled',
] as const;
export const runEventTypeSchema = z.enum(RUN_EVENT_TYPES);
export type RunEventType = z.infer<typeof runEventTypeSchema>;

/**
 * Payloads keyed by event type. The runtime emits these over SSE and the API
 * persists each one as a `run_events` row.
 */
export interface RunEventData {
  run_started: { agentId: string; model: string; iteration: number };
  planning: { iteration: number; message: string };
  message_delta: { iteration: number; delta: string };
  message_completed: { iteration: number; content: string; toolCalls: ToolCall[] | null };
  tool_call: { iteration: number; toolCallId: string; name: string; arguments: unknown };
  tool_result: {
    iteration: number;
    toolCallId: string;
    name: string;
    ok: boolean;
    result?: unknown;
    error?: string;
    durationMs: number;
  };
  approval_requested: { iteration: number; toolCallId: string; name: string };
  approval_resolved: {
    iteration: number;
    toolCallId: string;
    approved: boolean;
    /** 'approved' | 'denied' | 'expired' — an expiry is not the same as a refusal. */
    status?: string;
    decidedBy?: string | null;
  };
  usage: RunUsage & { iteration: number };
  delegation_started: {
    iteration: number;
    depth: number;
    tasks: { agent: string; task: string }[];
  };
  delegation_completed: {
    iteration: number;
    depth: number;
    results: { agent: string; ok: boolean; iterations: number; error?: string | null }[];
  };
  run_completed: { output: string; iterations: number; usage: RunUsage };
  run_failed: { error: string; iterations: number };
  run_cancelled: { iterations: number };
}

export interface RunEvent<T extends RunEventType = RunEventType> {
  id: string;
  workspaceId: string;
  runId: string;
  seq: number;
  type: T;
  data: T extends keyof RunEventData ? RunEventData[T] : Record<string, unknown>;
  createdAt: Date;
}

/** One frame of the runtime's SSE stream, before it becomes a row. */
export interface RuntimeStreamEvent<T extends RunEventType = RunEventType> {
  seq: number;
  type: T;
  data: T extends keyof RunEventData ? RunEventData[T] : Record<string, unknown>;
}

// ===========================================================================
// Step 4 - Memory / RAG (Section 3 Phase 4, Section 10)
// ===========================================================================

/**
 * Must match `vector(N)` in the latest embedding migration and EMBEDDING_DIM
 * in the runtime's config. Changing it requires a migration — see
 * 0008_embedding_dim_1024.sql.
 */
export const EMBEDDING_DIMENSION = 1024;

// ---------------------------------------------------------------------------
// documents
// ---------------------------------------------------------------------------

/** Section 3 Phase 4: "PDF, DOCX, TXT, Markdown and CSV uploads". */
export const DOCUMENT_SOURCE_TYPES = ['pdf', 'docx', 'txt', 'markdown', 'csv'] as const;
export const documentSourceTypeSchema = z.enum(DOCUMENT_SOURCE_TYPES);
export type DocumentSourceType = z.infer<typeof documentSourceTypeSchema>;

export const DOCUMENT_STATUSES = ['pending', 'processing', 'ready', 'failed'] as const;
export const documentStatusSchema = z.enum(DOCUMENT_STATUSES);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export interface Document {
  id: string;
  workspaceId: string;
  title: string;
  filename: string;
  mimeType: string;
  sourceType: DocumentSourceType;
  byteSize: number;
  status: DocumentStatus;
  error: string | null;
  textChars: number;
  chunkCount: number;
  metadata: Record<string, unknown>;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Chunk {
  id: string;
  workspaceId: string;
  documentId: string;
  ordinal: number;
  content: string;
  tokenEstimate: number;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

/** Largest upload accepted, in bytes. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

// ---------------------------------------------------------------------------
// memories
// ---------------------------------------------------------------------------

/**
 * Section 3 Phase 4 asks for long-term memory *and* "episodic memory for
 * previous task executions" - semantic is a fact worth keeping, episodic is
 * what happened on a run.
 */
export const MEMORY_KINDS = ['semantic', 'episodic'] as const;
export const memoryKindSchema = z.enum(MEMORY_KINDS);
export type MemoryKind = z.infer<typeof memoryKindSchema>;

export interface Memory {
  id: string;
  workspaceId: string;
  agentId: string | null;
  kind: MemoryKind;
  content: string;
  sourceRunId: string | null;
  importance: number;
  metadata: Record<string, unknown>;
  accessCount: number;
  lastAccessedAt: Date | null;
  createdAt: Date;
}

export const createMemorySchema = z.object({
  content: z.string().min(1).max(2000),
  agentId: z.string().uuid().nullable().default(null),
  kind: memoryKindSchema.default('semantic'),
  importance: z.number().min(0).max(1).default(0.5),
});
export type CreateMemoryInput = z.infer<typeof createMemorySchema>;

// ---------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------

export interface KnowledgeSearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  ordinal: number;
  content: string;
  /** Cosine similarity in [0, 1]; higher is closer. */
  similarity: number;
}

export interface MemorySearchResult {
  memoryId: string;
  kind: MemoryKind;
  content: string;
  similarity: number;
  createdAt: string;
}

/**
 * Header authorising the runtime's retrieval callbacks. Those endpoints carry
 * no user session, so this shared secret is what authorises them.
 */
export const INTERNAL_TOKEN_HEADER = 'x-internal-token';

export const internalSearchSchema = z.object({
  workspaceId: z.string().uuid(),
  embedding: z.array(z.number()).length(EMBEDDING_DIMENSION),
  limit: z.number().int().min(1).max(50).default(5),
  documentId: z.string().uuid().nullish(),
});

export const internalMemorySearchSchema = z.object({
  workspaceId: z.string().uuid(),
  embedding: z.array(z.number()).length(EMBEDDING_DIMENSION),
  limit: z.number().int().min(1).max(50).default(5),
  agentId: z.string().uuid().nullish(),
  kind: memoryKindSchema.nullish(),
});

export const internalMemoryWriteSchema = z.object({
  workspaceId: z.string().uuid(),
  agentId: z.string().uuid().nullish(),
  content: z.string().min(1).max(2000),
  embedding: z.array(z.number()).length(EMBEDDING_DIMENSION),
  kind: memoryKindSchema.default('semantic'),
  importance: z.number().min(0).max(1).default(0.5),
  sourceRunId: z.string().uuid().nullish(),
});

// ===========================================================================
// Step 5 - MCP integration (Section 3 Phase 3, Section 10: `integrations`)
// ===========================================================================

export const MCP_TRANSPORTS = ['stdio', 'sse', 'http'] as const;
export const mcpTransportSchema = z.enum(MCP_TRANSPORTS);
export type McpTransport = z.infer<typeof mcpTransportSchema>;

export const INTEGRATION_STATUSES = ['unknown', 'connected', 'failed'] as const;
export const integrationStatusSchema = z.enum(INTEGRATION_STATUSES);
export type IntegrationStatus = z.infer<typeof integrationStatusSchema>;

export interface Integration {
  id: string;
  workspaceId: string;
  slug: string;
  name: string;
  kind: 'mcp';
  transport: McpTransport;
  /** Credentials are redacted before this ever leaves the API. */
  config: Record<string, unknown>;
  enabled: boolean;
  status: IntegrationStatus;
  lastError: string | null;
  lastConnectedAt: Date | null;
  toolCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** stdio spawns a process on the runtime host; sse/http call a URL. */
const stdioConfigSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).default({}),
});

const urlConfigSchema = z.object({
  url: z.string().url(),
  headers: z.record(z.string()).default({}),
});

export const createIntegrationSchema = z
  .object({
    name: z.string().min(1).max(120),
    slug: z
      .string()
      .min(1)
      .max(39)
      .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Use lowercase letters, numbers, hyphens and underscores'),
    transport: mcpTransportSchema,
    config: z.record(z.unknown()),
    enabled: z.boolean().default(true),
  })
  .superRefine((value, context) => {
    const schema = value.transport === 'stdio' ? stdioConfigSchema : urlConfigSchema;
    const parsed = schema.safeParse(value.config);

    if (!parsed.success) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['config'],
        message:
          value.transport === 'stdio'
            ? 'stdio servers need a `command`, with optional `args` and `env`.'
            : 'sse and http servers need a `url`, with optional `headers`.',
      });
    }
  });
export type CreateIntegrationInput = z.infer<typeof createIntegrationSchema>;

export const updateIntegrationSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  config: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});
export type UpdateIntegrationInput = z.infer<typeof updateIntegrationSchema>;

/** Result of asking a server what it currently offers. */
export interface McpDiscoveryResult {
  slug: string;
  name: string;
  ok: boolean;
  error: string | null;
  toolCount: number;
}

/**
 * Config keys whose values are replaced with a placeholder before leaving the
 * API. `env` and `headers` are where an MCP server's credentials live.
 */
export const REDACTED = '__redacted__';

// ===========================================================================
// Step 8 - Production-like features (Section 3 Phase 7, Section 10)
// ===========================================================================

// ---------------------------------------------------------------------------
// approvals (Section 7: "Require approval for sensitive actions")
// ---------------------------------------------------------------------------

/** `cancelled`: the run was stopped while the request was still pending. */
export const APPROVAL_STATUSES = ['pending', 'approved', 'denied', 'expired', 'cancelled'] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export interface Approval {
  id: string;
  workspaceId: string;
  runId: string;
  /** The model's own id for the call, so a decision binds to that invocation. */
  toolCallId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  status: ApprovalStatus;
  reason: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

export const decideApprovalSchema = z.object({
  approved: z.boolean(),
  reason: z.string().max(500).optional(),
});
export type DecideApprovalInput = z.infer<typeof decideApprovalSchema>;

export const internalApprovalSchema = z.object({
  workspaceId: z.string().uuid(),
  runId: z.string().uuid(),
  toolCallId: z.string().min(1).max(200),
  toolName: z.string().min(1).max(200),
  arguments: z.record(z.unknown()).default({}),
  timeoutSeconds: z.number().int().min(30).max(86400).default(900),
});

// ---------------------------------------------------------------------------
// tasks (Section 10: "Scheduled/background tasks")
// ---------------------------------------------------------------------------

export const TASK_KINDS = ['once', 'scheduled'] as const;
export const taskKindSchema = z.enum(TASK_KINDS);
export type TaskKind = z.infer<typeof taskKindSchema>;

export interface Task {
  id: string;
  workspaceId: string;
  agentId: string;
  name: string;
  kind: TaskKind;
  cronExpression: string | null;
  input: string;
  enabled: boolean;
  lastRunId: string | null;
  lastRunAt: Date | null;
  lastStatus: string | null;
  runCount: number;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Five fields, standard cron. Validated here so a bad one cannot be stored. */
export const cronExpressionSchema = z
  .string()
  .trim()
  .regex(
    /^(\S+\s+){4}\S+$/,
    'A cron expression needs five fields: minute hour day-of-month month day-of-week',
  );

export const createTaskSchema = z
  .object({
    agentId: z.string().uuid(),
    name: z.string().min(1).max(120),
    kind: taskKindSchema.default('once'),
    cronExpression: cronExpressionSchema.nullable().default(null),
    input: z.string().min(1).max(20000),
    enabled: z.boolean().default(true),
  })
  .superRefine((value, context) => {
    // A scheduled task with no cron would never fire; a one-off with one is
    // misleading. The database enforces the same rule.
    if (value.kind === 'scheduled' && !value.cronExpression) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cronExpression'],
        message: 'A scheduled task needs a cron expression.',
      });
    }
    if (value.kind === 'once' && value.cronExpression) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cronExpression'],
        message: 'A one-off task must not have a cron expression.',
      });
    }
  });
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  input: z.string().min(1).max(20000).optional(),
  enabled: z.boolean().optional(),
  cronExpression: cronExpressionSchema.nullable().optional(),
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

// ---------------------------------------------------------------------------
// artifacts (Section 10: "Generated files and outputs")
// ---------------------------------------------------------------------------

export const ARTIFACT_KINDS = [
  'report',
  'csv',
  'pdf',
  'json',
  'text',
  'markdown',
  'screenshot',
] as const;
export const artifactKindSchema = z.enum(ARTIFACT_KINDS);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

export interface Artifact {
  id: string;
  workspaceId: string;
  runId: string | null;
  name: string;
  kind: ArtifactKind;
  mimeType: string;
  storagePath: string;
  byteSize: number;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export const internalArtifactSchema = z.object({
  workspaceId: z.string().uuid(),
  // A sub-agent's run id is composite ("parent:agent:iteration:task"), so anything
  // that is not a plain uuid is stored as null rather than rejected.
  runId: z
    .string()
    .nullish()
    .transform((value) => (value && /^[0-9a-f-]{36}$/i.test(value) ? value : null)),
  name: z.string().min(1).max(200),
  kind: artifactKindSchema,
  mimeType: z.string().min(1).max(200),
  storagePath: z.string().min(1).max(500),
  byteSize: z.number().int().min(0),
});

// ===========================================================================
// Step 9 - Visual workflow builder (Section 3 Phase 8)
// ===========================================================================

/** Exactly the node types Section 3 Phase 8 names. */
export const WORKFLOW_NODE_TYPES = [
  'agent',
  'tool',
  'condition',
  'parallel',
  'approval',
  'end',
] as const;
export const workflowNodeTypeSchema = z.enum(WORKFLOW_NODE_TYPES);
export type WorkflowNodeType = z.infer<typeof workflowNodeTypeSchema>;

/**
 * What each node needs to run. Kept as one permissive object rather than a
 * discriminated union per type, because React Flow edits nodes in place and a
 * half-configured node must still be savable.
 */
export const workflowNodeDataSchema = z.object({
  label: z.string().max(120).default(''),
  /** agent: which agent runs, and what it is asked. */
  agentId: z.string().uuid().nullish(),
  prompt: z.string().max(10000).nullish(),
  /** tool: which tool, with what arguments. */
  toolName: z.string().max(120).nullish(),
  toolArguments: z.record(z.unknown()).nullish(),
  /** condition: a comparison against a previous node's output. */
  expression: z.string().max(500).nullish(),
  /** approval: what the reviewer is being asked to allow. */
  reason: z.string().max(500).nullish(),
});
export type WorkflowNodeData = z.infer<typeof workflowNodeDataSchema>;

export const workflowNodeSchema = z.object({
  id: z.string().min(1).max(64),
  type: workflowNodeTypeSchema,
  position: z.object({ x: z.number(), y: z.number() }),
  data: workflowNodeDataSchema,
});
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const workflowEdgeSchema = z.object({
  id: z.string().min(1).max(128),
  source: z.string().min(1).max(64),
  target: z.string().min(1).max(64),
  /**
   * Which branch of a condition this edge is. 'true'/'false' on a condition's
   * outgoing edges; absent elsewhere.
   */
  sourceHandle: z.string().max(32).nullish(),
  label: z.string().max(64).nullish(),
});
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export const workflowGraphSchema = z.object({
  nodes: z.array(workflowNodeSchema).max(100),
  edges: z.array(workflowEdgeSchema).max(200),
});
export type WorkflowGraph = z.infer<typeof workflowGraphSchema>;

export interface Workflow {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  graph: WorkflowGraph;
  enabled: boolean;
  lastRunId: string | null;
  lastRunAt: Date | null;
  runCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export const createWorkflowSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  graph: workflowGraphSchema.default({ nodes: [], edges: [] }),
});
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;

export const updateWorkflowSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  graph: workflowGraphSchema.optional(),
  enabled: z.boolean().optional(),
});
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;

export interface WorkflowValidationIssue {
  nodeId: string | null;
  message: string;
}

/**
 * What a condition node's test may say.
 *
 * Exported so the evaluator in apps/api uses the same list. Two copies would
 * drift, and the failure mode is silent: the editor would accept an operator
 * the executor does not implement, and the branch would just never be taken.
 */
export const CONDITION_OPERATORS = ['contains', 'not-contains', 'equals', 'matches'] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

/** Tests that take no operand. */
export const CONDITION_BARE = ['empty', 'not-empty'] as const;

/**
 * Why an expression is unusable, or null when it is fine.
 *
 * A malformed test is not a small problem. `evaluateCondition` returns false
 * for anything it cannot parse — deliberately, since guessing a branch would
 * be worse — so a typo sends every run down the same path with nothing to
 * show that the test was never really evaluated.
 */
export function conditionExpressionProblem(expression: string): string | null {
  const raw = expression.trim();
  if (!raw) return 'Give this condition something to test.';

  if ((CONDITION_BARE as readonly string[]).includes(raw.toLowerCase())) return null;

  const separator = raw.indexOf(':');
  if (separator === -1) {
    return (
      `"${raw}" is not a test. Use one of ` +
      `${CONDITION_OPERATORS.map((o) => `${o}: value`).join(', ')}, ` +
      `or ${CONDITION_BARE.join(' / ')}.`
    );
  }

  const operator = raw.slice(0, separator).trim().toLowerCase();
  const operand = raw.slice(separator + 1).trim();

  if (!(CONDITION_OPERATORS as readonly string[]).includes(operator)) {
    return `"${operator}" is not a known test. Use ${CONDITION_OPERATORS.join(', ')}.`;
  }

  if (!operand) return `"${operator}:" needs something to compare against.`;

  if (operator === 'matches') {
    try {
      new RegExp(operand);
    } catch {
      return `"${operand}" is not a valid regular expression.`;
    }
  }

  return null;
}

/**
 * Check a graph before it is executed.
 *
 * Run on both sides: the editor shows the issues, and the API refuses to
 * execute a graph that has any. A workflow that fails halfway because a node
 * was never configured is worse than one that refuses to start.
 */
export function validateWorkflow(graph: WorkflowGraph): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];

  if (graph.nodes.length === 0) {
    issues.push({ nodeId: null, message: 'The workflow has no nodes.' });
    return issues;
  }

  const ids = new Set(graph.nodes.map((node) => node.id));
  const withIncoming = new Set(graph.edges.map((edge) => edge.target));

  for (const edge of graph.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) {
      issues.push({ nodeId: null, message: 'An edge refers to a node that does not exist.' });
    }
  }

  // Something has to run first.
  if (!graph.nodes.some((node) => !withIncoming.has(node.id))) {
    issues.push({
      nodeId: null,
      message: 'Every node has an input, so there is nowhere to start. Remove a connection.',
    });
  }

  if (!graph.nodes.some((node) => node.type === 'end')) {
    issues.push({
      nodeId: null,
      message: 'Add an end node so the workflow knows when it is done.',
    });
  }

  for (const node of graph.nodes) {
    const outgoing = graph.edges.filter((edge) => edge.source === node.id);

    if (node.type === 'agent' && !node.data.agentId) {
      issues.push({ nodeId: node.id, message: 'Choose an agent for this node.' });
    }
    if (node.type === 'tool' && !node.data.toolName) {
      issues.push({ nodeId: node.id, message: 'Choose a tool for this node.' });
    }
    if (node.type === 'condition') {
      const problem = conditionExpressionProblem(node.data.expression ?? '');
      if (problem) {
        issues.push({ nodeId: node.id, message: problem });
      }
      // Without both branches the condition can only ever go one way.
      const branches = new Set(outgoing.map((edge) => edge.sourceHandle ?? 'true'));
      if (!branches.has('true') || !branches.has('false')) {
        issues.push({
          nodeId: node.id,
          message: 'A condition needs both a true and a false branch.',
        });
      }
    }
    if (node.type === 'parallel' && outgoing.length < 2) {
      issues.push({
        nodeId: node.id,
        message: 'A parallel node needs at least two branches to be worth having.',
      });
    }
    if (node.type === 'end' && outgoing.length > 0) {
      issues.push({ nodeId: node.id, message: 'An end node cannot lead anywhere.' });
    }
  }

  return issues;
}
