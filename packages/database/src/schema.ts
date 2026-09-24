/**
 * Drizzle schema mirroring infrastructure/migrations/*.sql.
 *
 * The SQL files are the source of truth (they are what actually runs); this
 * module exists to give the API typed queries over the same tables. Any change
 * here must have a matching migration file.
 *
 * Step 1 covers the Section 10 tables users / workspaces / workspace_members,
 * plus Better Auth's session storage.
 */
import type {
  AgentRole,
  ApprovalStatus,
  ArtifactKind,
  DocumentSourceType,
  DocumentStatus,
  IntegrationStatus,
  McpTransport,
  MemoryKind,
  MessageRole,
  TaskKind,
  WorkflowGraph,
  RetryPolicy,
  RunEventType,
  RunStatus,
  ToolCall,
  ToolPermissions,
} from '@agent-os/types';
import { relations } from 'drizzle-orm';
import { EMBEDDING_DIMENSION } from '@agent-os/types';
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// users (Section 10)
// ---------------------------------------------------------------------------
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull().default(''),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Better Auth storage (Section 8: Better Auth)
// ---------------------------------------------------------------------------
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userIdIdx: index('sessions_user_id_idx').on(table.userId),
    expiresAtIdx: index('sessions_expires_at_idx').on(table.expiresAt),
  }),
);

export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userIdIdx: index('accounts_user_id_idx').on(table.userId),
    providerAccountUnique: unique('accounts_provider_id_account_id_key').on(
      table.providerId,
      table.accountId,
    ),
  }),
);

export const verifications = pgTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    identifierIdx: index('verifications_identifier_idx').on(table.identifier),
  }),
);

// ---------------------------------------------------------------------------
// workspaces (Section 10: multi-tenant workspace boundary)
// ---------------------------------------------------------------------------
export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    ownerIdIdx: index('workspaces_owner_id_idx').on(table.ownerId),
  }),
);

// ---------------------------------------------------------------------------
// workspace_members (Section 10)
// ---------------------------------------------------------------------------
export const workspaceMembers = pgTable(
  'workspace_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('workspace_members_workspace_id_idx').on(table.workspaceId),
    userIdIdx: index('workspace_members_user_id_idx').on(table.userId),
    membershipUnique: unique('workspace_members_unique').on(table.workspaceId, table.userId),
  }),
);

// ===========================================================================
// Step 2 - Agent runtime (Section 10). Mirrors 0002_agents_runs.sql.
// ===========================================================================

export const agents = pgTable(
  'agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    systemPrompt: text('system_prompt').notNull().default(''),
    model: text('model').notNull(),
    temperature: real('temperature').notNull().default(0.7),
    maxTokens: integer('max_tokens'),
    maxIterations: integer('max_iterations').notNull().default(10),
    role: text('role').$type<AgentRole>().notNull().default('custom'),
    canDelegate: boolean('can_delegate').notNull().default(false),
    maxDelegationDepth: integer('max_delegation_depth').notNull().default(2),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('agents_workspace_id_idx').on(table.workspaceId),
    nameUnique: unique('agents_name_unique').on(table.workspaceId, table.name),
  }),
);

export const agentTools = pgTable(
  'agent_tools',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    toolName: text('tool_name').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    permissions: jsonb('permissions').$type<ToolPermissions>().notNull(),
    timeoutMs: integer('timeout_ms').notNull().default(30000),
    retryPolicy: jsonb('retry_policy').$type<RetryPolicy>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('agent_tools_workspace_id_idx').on(table.workspaceId),
    agentIdIdx: index('agent_tools_agent_id_idx').on(table.agentId),
    toolUnique: unique('agent_tools_unique').on(table.agentId, table.toolName),
  }),
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('New conversation'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('conversations_workspace_id_idx').on(table.workspaceId),
    agentIdIdx: index('conversations_agent_id_idx').on(table.agentId),
  }),
);

export const runs = pgTable(
  'runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    status: text('status').$type<RunStatus>().notNull().default('queued'),
    model: text('model').notNull(),
    input: text('input').notNull().default(''),
    output: text('output'),
    error: text('error'),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    totalTokens: integer('total_tokens').notNull().default(0),
    // numeric comes back as a string from postgres.js; callers parse it.
    estimatedCostUsd: numeric('estimated_cost_usd', { precision: 12, scale: 6 })
      .notNull()
      .default('0'),
    iterations: integer('iterations').notNull().default(0),
    // Self-reference, so the FK is declared in SQL rather than here.
    parentRunId: uuid('parent_run_id'),
    depth: integer('depth').notNull().default(0),
    // Set when this run is a workflow execution rather than an agent run.
    workflowId: uuid('workflow_id'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => ({
    workspaceIdIdx: index('runs_workspace_id_idx').on(table.workspaceId),
    agentIdIdx: index('runs_agent_id_idx').on(table.agentId),
    conversationIdIdx: index('runs_conversation_id_idx').on(table.conversationId),
  }),
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    role: text('role').$type<MessageRole>().notNull(),
    content: text('content').notNull().default(''),
    toolCalls: jsonb('tool_calls').$type<ToolCall[] | null>(),
    toolCallId: text('tool_call_id'),
    toolName: text('tool_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('messages_workspace_id_idx').on(table.workspaceId),
    conversationIdx: index('messages_conversation_idx').on(table.conversationId, table.createdAt),
    runIdIdx: index('messages_run_id_idx').on(table.runId),
  }),
);

export const runEvents = pgTable(
  'run_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').$type<RunEventType>().notNull(),
    data: jsonb('data').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('run_events_workspace_id_idx').on(table.workspaceId),
    runSeqIdx: index('run_events_run_seq_idx').on(table.runId, table.seq),
    seqUnique: unique('run_events_seq_unique').on(table.runId, table.seq),
  }),
);

// ===========================================================================
// Step 4 - Memory / RAG (Section 10). Mirrors 0003_memory_rag.sql.
// ===========================================================================

/**
 * pgvector's `vector` type has no Drizzle primitive here, so it is declared as
 * a custom type. Values are written as the literal '[1,2,3]' pgvector expects
 * and read back the same way.
 */
export const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return `vector(${EMBEDDING_DIMENSION})`;
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    return value.slice(1, -1).split(',').map(Number);
  },
});

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull().default(''),
    sourceType: text('source_type').$type<DocumentSourceType>().notNull(),
    byteSize: integer('byte_size').notNull().default(0),
    status: text('status').$type<DocumentStatus>().notNull().default('pending'),
    error: text('error'),
    textChars: integer('text_chars').notNull().default(0),
    chunkCount: integer('chunk_count').notNull().default(0),
    metadata: jsonb('metadata').notNull().default({}),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('documents_workspace_id_idx').on(table.workspaceId),
  }),
);

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    content: text('content').notNull(),
    tokenEstimate: integer('token_estimate').notNull().default(0),
    embedding: vector('embedding'),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('chunks_workspace_id_idx').on(table.workspaceId),
    documentIdIdx: index('chunks_document_id_idx').on(table.documentId),
    ordinalUnique: unique('chunks_ordinal_unique').on(table.documentId, table.ordinal),
  }),
);

export const memories = pgTable(
  'memories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<MemoryKind>().notNull().default('semantic'),
    content: text('content').notNull(),
    embedding: vector('embedding'),
    sourceRunId: uuid('source_run_id').references(() => runs.id, { onDelete: 'set null' }),
    importance: real('importance').notNull().default(0.5),
    metadata: jsonb('metadata').notNull().default({}),
    accessCount: integer('access_count').notNull().default(0),
    lastAccessedAt: timestamp('last_accessed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('memories_workspace_id_idx').on(table.workspaceId),
    agentIdIdx: index('memories_agent_id_idx').on(table.agentId),
    kindIdx: index('memories_kind_idx').on(table.workspaceId, table.kind),
  }),
);

// ===========================================================================
// Step 5 - MCP integration (Section 10). Mirrors 0004_integrations.sql.
// ===========================================================================

export const integrations = pgTable(
  'integrations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    kind: text('kind').$type<'mcp'>().notNull().default('mcp'),
    transport: text('transport').$type<McpTransport>().notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    enabled: boolean('enabled').notNull().default(true),
    status: text('status').$type<IntegrationStatus>().notNull().default('unknown'),
    lastError: text('last_error'),
    lastConnectedAt: timestamp('last_connected_at', { withTimezone: true }),
    toolCount: integer('tool_count').notNull().default(0),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('integrations_workspace_id_idx').on(table.workspaceId),
    slugUnique: unique('integrations_slug_unique').on(table.workspaceId, table.slug),
  }),
);

// ===========================================================================
// Step 8 - Production-like features (Section 10). Mirrors 0006.
// ===========================================================================

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    toolCallId: text('tool_call_id').notNull(),
    toolName: text('tool_name').notNull(),
    arguments: jsonb('arguments').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').$type<ApprovalStatus>().notNull().default('pending'),
    reason: text('reason'),
    decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('approvals_workspace_id_idx').on(table.workspaceId),
    runIdIdx: index('approvals_run_id_idx').on(table.runId),
    callUnique: unique('approvals_call_unique').on(table.runId, table.toolCallId),
  }),
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').$type<TaskKind>().notNull().default('once'),
    cronExpression: text('cron_expression'),
    input: text('input').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    lastRunId: uuid('last_run_id').references(() => runs.id, { onDelete: 'set null' }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastStatus: text('last_status'),
    runCount: integer('run_count').notNull().default(0),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('tasks_workspace_id_idx').on(table.workspaceId),
    agentIdIdx: index('tasks_agent_id_idx').on(table.agentId),
  }),
);

export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    kind: text('kind').$type<ArtifactKind>().notNull(),
    mimeType: text('mime_type').notNull().default('application/octet-stream'),
    storagePath: text('storage_path').notNull(),
    byteSize: integer('byte_size').notNull().default(0),
    metadata: jsonb('metadata').notNull().default({}),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('artifacts_workspace_id_idx').on(table.workspaceId),
    runIdIdx: index('artifacts_run_id_idx').on(table.runId),
  }),
);

// ===========================================================================
// Step 9 - Visual workflow builder (Section 3 Phase 8). Mirrors 0007.
// ===========================================================================

export const workflows = pgTable(
  'workflows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    graph: jsonb('graph').$type<WorkflowGraph>().notNull(),
    enabled: boolean('enabled').notNull().default(true),
    lastRunId: uuid('last_run_id'),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    runCount: integer('run_count').notNull().default(0),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workspaceIdIdx: index('workflows_workspace_id_idx').on(table.workspaceId),
    nameUnique: unique('workflows_name_unique').on(table.workspaceId, table.name),
  }),
);

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------
export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  accounts: many(accounts),
  memberships: many(workspaceMembers),
  ownedWorkspaces: many(workspaces),
}));

export const workspacesRelations = relations(workspaces, ({ one, many }) => ({
  owner: one(users, { fields: [workspaces.ownerId], references: [users.id] }),
  members: many(workspaceMembers),
}));

export const workspaceMembersRelations = relations(workspaceMembers, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [workspaceMembers.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, { fields: [workspaceMembers.userId], references: [users.id] }),
}));

export const agentsRelations = relations(agents, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [agents.workspaceId], references: [workspaces.id] }),
  tools: many(agentTools),
  conversations: many(conversations),
  runs: many(runs),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  agent: one(agents, { fields: [conversations.agentId], references: [agents.id] }),
  messages: many(messages),
  runs: many(runs),
}));

export const runsRelations = relations(runs, ({ one, many }) => ({
  agent: one(agents, { fields: [runs.agentId], references: [agents.id] }),
  conversation: one(conversations, {
    fields: [runs.conversationId],
    references: [conversations.id],
  }),
  events: many(runEvents),
}));

export const runEventsRelations = relations(runEvents, ({ one }) => ({
  run: one(runs, { fields: [runEvents.runId], references: [runs.id] }),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [documents.workspaceId], references: [workspaces.id] }),
  chunks: many(chunks),
}));

export const chunksRelations = relations(chunks, ({ one }) => ({
  document: one(documents, { fields: [chunks.documentId], references: [documents.id] }),
}));

export const schema = {
  users,
  sessions,
  accounts,
  verifications,
  workspaces,
  workspaceMembers,
  agents,
  agentTools,
  conversations,
  messages,
  runs,
  runEvents,
  documents,
  chunks,
  memories,
  integrations,
  approvals,
  tasks,
  artifacts,
  workflows,
  usersRelations,
  workspacesRelations,
  workspaceMembersRelations,
  agentsRelations,
  conversationsRelations,
  runsRelations,
  runEventsRelations,
  documentsRelations,
  chunksRelations,
};
