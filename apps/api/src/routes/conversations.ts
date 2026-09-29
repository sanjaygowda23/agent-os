/**
 * Conversations and their messages (roadmap Section 10: `conversations`,
 * `messages`; Section 3 Phase 1: "Chat interface and conversation history").
 */
import {
  and,
  asc,
  desc,
  eq,
  getDatabase,
  agents,
  conversations,
  messages,
} from '@agent-os/database';
import { createConversationSchema } from '@agent-os/types';
import type { FastifyPluginAsync } from 'fastify';

import { requireRole, requireWorkspace } from '../plugins/workspace-scope.js';

interface ConversationParams {
  conversationId: string;
}

const conversationRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/conversations', { preHandler: requireWorkspace }, async (request) => {
    const agentId = (request.query as { agentId?: string } | undefined)?.agentId;

    const where = agentId
      ? and(
          eq(conversations.workspaceId, request.workspace!.id),
          eq(conversations.agentId, agentId),
        )
      : eq(conversations.workspaceId, request.workspace!.id);

    const rows = await getDatabase()
      .select()
      .from(conversations)
      .where(where)
      .orderBy(desc(conversations.updatedAt))
      .limit(100);

    return { conversations: rows };
  });

  app.post('/api/conversations', { preHandler: requireRole('member') }, async (request, reply) => {
    const parsed = createConversationSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'invalid_body',
          message: 'Invalid conversation payload.',
          details: parsed.error.flatten(),
        },
      });
    }

    const db = getDatabase();

    // The agent must belong to this workspace - an agent id from the body is
    // never trusted on its own.
    const [agent] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.id, parsed.data.agentId), eq(agents.workspaceId, request.workspace!.id)))
      .limit(1);

    if (!agent) {
      return reply
        .status(404)
        .send({ error: { code: 'agent_not_found', message: 'Agent not found.' } });
    }

    const [created] = await db
      .insert(conversations)
      .values({
        workspaceId: request.workspace!.id,
        agentId: agent.id,
        title: parsed.data.title ?? 'New conversation',
        createdBy: request.user!.id,
      })
      .returning();

    return reply.status(201).send({ conversation: created });
  });

  app.get<{ Params: ConversationParams }>(
    '/api/conversations/:conversationId',
    { preHandler: requireWorkspace },
    async (request, reply) => {
      const db = getDatabase();

      const [conversation] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.id, request.params.conversationId),
            eq(conversations.workspaceId, request.workspace!.id),
          ),
        )
        .limit(1);

      if (!conversation) {
        return reply.status(404).send({
          error: { code: 'conversation_not_found', message: 'Conversation not found.' },
        });
      }

      const rows = await db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conversation.id))
        .orderBy(asc(messages.createdAt));

      return { conversation, messages: rows };
    },
  );

  app.delete<{ Params: ConversationParams }>(
    '/api/conversations/:conversationId',
    { preHandler: requireRole('member') },
    async (request, reply) => {
      const [deleted] = await getDatabase()
        .delete(conversations)
        .where(
          and(
            eq(conversations.id, request.params.conversationId),
            eq(conversations.workspaceId, request.workspace!.id),
          ),
        )
        .returning({ id: conversations.id });

      // Nothing matched: not in this workspace, or already gone. A 204 would
      // report a delete that did not happen.
      if (!deleted) {
        return reply.status(404).send({
          error: { code: 'conversation_not_found', message: 'Conversation not found.' },
        });
      }

      return reply.status(204).send();
    },
  );
};

export default conversationRoutes;
