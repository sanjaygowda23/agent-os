'use client';

import { MessagesSquare } from 'lucide-react';
import Link from 'next/link';

import { ConfirmDelete } from '@/components/confirm-delete';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ListSkeleton } from '@/components/ui/states';
import { useAgents, useConversations, useDeleteConversation } from '@/lib/agents';

export default function ConversationsPage() {
  const { data: conversations, isLoading } = useConversations();
  const { data: agents } = useAgents();
  const remove = useDeleteConversation();

  const agentName = (agentId: string) =>
    agents?.find((agent) => agent.id === agentId)?.name ?? 'Unknown agent';

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow="Operate"
        title="Conversations"
        description="Chat history across every agent in this workspace."
      />

      {isLoading ? (
        <ListSkeleton rows={3} />
      ) : !conversations || conversations.length === 0 ? (
        <EmptyState
          icon={MessagesSquare}
          title="No conversations yet"
          description="Start one from an agent's Chat tab and it will show up here."
        />
      ) : (
        <ul className="space-y-2.5">
          {conversations.map((conversation, index) => (
            <li
              key={conversation.id}
              className="animate-in-up relative"
              style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
            >
              <Link
                href={`/agents/${conversation.agentId}?conversation=${conversation.id}`}
                className="group flex items-center gap-3.5 rounded-xl border border-border bg-card py-3.5 pl-4 pr-28 shadow-subtle transition-all duration-150 ease-out hover:-translate-y-px hover:border-border-strong hover:shadow-elevated"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:bg-primary-subtle group-hover:text-primary">
                  <MessagesSquare className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{conversation.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {agentName(conversation.agentId)}
                    <span className="mx-1.5 text-muted-foreground/40" aria-hidden>
                      ·
                    </span>
                    {new Date(conversation.updatedAt).toLocaleString()}
                  </p>
                </div>
              </Link>
              {/* Beside the link rather than inside it: a button within an anchor
                  is invalid, and a click on it would also open the chat. */}
              <div className="absolute inset-y-0 right-3 flex items-center">
                <ConfirmDelete
                  question="Delete this conversation?"
                  pending={remove.isPending && remove.variables === conversation.id}
                  onConfirm={() => remove.mutate(conversation.id)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
