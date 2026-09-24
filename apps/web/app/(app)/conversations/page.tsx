'use client';

import Link from 'next/link';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAgents, useConversations } from '@/lib/agents';

export default function ConversationsPage() {
  const { data: conversations, isLoading } = useConversations();
  const { data: agents } = useAgents();

  const agentName = (agentId: string) =>
    agents?.find((agent) => agent.id === agentId)?.name ?? 'Unknown agent';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Conversations</h1>
        <p className="text-sm text-muted-foreground">Chat history across every agent.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : !conversations || conversations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No conversations yet. Start one from an agent&apos;s Chat tab.
            </p>
          ) : (
            conversations.map((conversation) => (
              <Link
                key={conversation.id}
                href={`/agents/${conversation.agentId}`}
                className="block rounded-md border px-4 py-3 transition-colors hover:bg-accent"
              >
                <p className="truncate text-sm font-medium">{conversation.title}</p>
                <p className="text-xs text-muted-foreground">
                  {agentName(conversation.agentId)} ·{' '}
                  {new Date(conversation.updatedAt).toLocaleString()}
                </p>
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
