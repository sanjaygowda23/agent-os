'use client';

/**
 * Memory explorer (roadmap Section 16.8; Section 3 Phase 4).
 *
 * Semantic memories are facts the agent was told to keep; episodic memories
 * are what happened on previous runs. Both are retrieved by similarity and
 * injected into the agent's context before each run, so seeing and correcting
 * them is the only way to fix an agent that has learned something wrong.
 *
 * Filtering and search are client-side: a workspace's memories are bounded
 * (200 rows), and a round trip per keystroke would be worse than the work.
 */
import type { Memory, MemoryKind } from '@agent-os/types';
import { Brain, History, Search } from 'lucide-react';
import { useMemo, useState } from 'react';

import { ListSkeleton } from '@/components/ui/states';
import { Markdown } from '@/components/markdown';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDeleteMemory, useMemories } from '@/lib/knowledge';
import { cn } from '@/lib/utils';

type Filter = 'all' | MemoryKind;

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'semantic', label: 'Remembered facts' },
  { value: 'episodic', label: 'Past runs' },
];

export function AgentMemoryTab({ agentId }: { agentId: string }) {
  const { data: memories, isLoading } = useMemories(agentId);
  const remove = useDeleteMemory(agentId);

  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return (memories ?? []).filter((memory) => {
      if (filter !== 'all' && memory.kind !== filter) return false;
      if (needle && !memory.content.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [memories, filter, query]);

  if (isLoading) return <ListSkeleton rows={2} />;

  if (!memories || memories.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No memories yet. This agent records one after each completed run, and can save facts
        deliberately with the <code>memory_save</code> tool.
      </p>
    );
  }

  const counts = {
    semantic: memories.filter((memory) => memory.kind === 'semantic').length,
    episodic: memories.filter((memory) => memory.kind === 'episodic').length,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((entry) => (
          <Button
            key={entry.value}
            variant={filter === entry.value ? 'default' : 'outline'}
            size="sm"
            onClick={() => setFilter(entry.value)}
          >
            {entry.label}
            {entry.value !== 'all' ? (
              <span className="ml-1 opacity-70">({counts[entry.value as MemoryKind]})</span>
            ) : null}
          </Button>
        ))}

        <div className="relative ml-auto min-w-48 flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search memories"
            className="pl-8"
          />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Retrieved by similarity and added to this agent&apos;s context before each run.
      </p>

      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing matches that.</p>
      ) : (
        <div className="space-y-2">
          {visible.map((memory) => (
            <MemoryCard key={memory.id} memory={memory} onForget={() => remove.mutate(memory.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function MemoryCard({ memory, onForget }: { memory: Memory; onForget: () => void }) {
  const Icon = memory.kind === 'episodic' ? History : Brain;

  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3.5 shadow-subtle transition-all duration-150 ease-out hover:border-border-strong hover:shadow-elevated">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Icon
              className={cn(
                'h-3.5 w-3.5',
                memory.kind === 'episodic' ? 'text-muted-foreground' : 'text-info',
              )}
            />
            <span className="text-[10px] uppercase text-muted-foreground">
              {memory.kind === 'episodic' ? 'past run' : 'remembered'}
            </span>
            <span className="text-xs text-muted-foreground">
              {new Date(memory.createdAt).toLocaleString()}
              {memory.accessCount > 0 ? ` · recalled ${memory.accessCount}×` : ''}
            </span>
          </div>

          <Markdown content={memory.content} className="mt-2" />

          {/* Importance decides what wins when several memories are close. */}
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1 w-24 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.round(memory.importance * 100)}%` }}
              />
            </div>
            <span className="text-[10px] text-muted-foreground">
              importance {memory.importance.toFixed(2)}
            </span>
          </div>
        </div>

        <Button variant="ghost" size="sm" onClick={onForget}>
          Forget
        </Button>
      </div>
    </div>
  );
}
