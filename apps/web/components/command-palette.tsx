'use client';

/**
 * ⌘K / Ctrl-K navigation and search.
 *
 * Ten sidebar entries plus every agent, run and document in the workspace is
 * more than a nav rail can carry. This is the operator's real index: type
 * three letters, hit enter.
 *
 * Hand-rolled rather than pulling in `cmdk`, to match the workspace switcher
 * that already does the same job in the header, and because the whole
 * behaviour is one filtered list plus four key handlers.
 */
import {
  Bot,
  CalendarClock,
  CornerDownLeft,
  Database,
  FileText,
  FolderOpen,
  ListChecks,
  MessagesSquare,
  Plug,
  Search,
  Settings,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAgents, useRuns } from '@/lib/agents';
import { useDocuments } from '@/lib/knowledge';
import { cn } from '@/lib/utils';

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: string;
  icon: LucideIcon;
  href: string;
}

const PAGES: Command[] = [
  { id: 'p-agents', label: 'Agents', group: 'Go to', icon: Bot, href: '/agents' },
  { id: 'p-tools', label: 'Tools', group: 'Go to', icon: Wrench, href: '/tools' },
  { id: 'p-knowledge', label: 'Knowledge', group: 'Go to', icon: Database, href: '/knowledge' },
  {
    id: 'p-integrations',
    label: 'Integrations',
    group: 'Go to',
    icon: Plug,
    href: '/integrations',
  },
  { id: 'p-runs', label: 'Runs', group: 'Go to', icon: FileText, href: '/runs' },
  {
    id: 'p-conversations',
    label: 'Conversations',
    group: 'Go to',
    icon: MessagesSquare,
    href: '/conversations',
  },
  { id: 'p-tasks', label: 'Tasks', group: 'Go to', icon: ListChecks, href: '/tasks' },
  {
    id: 'p-automations',
    label: 'Automations',
    group: 'Go to',
    icon: CalendarClock,
    href: '/automations',
  },
  { id: 'p-files', label: 'Files', group: 'Go to', icon: FolderOpen, href: '/files' },
  { id: 'p-settings', label: 'Settings', group: 'Go to', icon: Settings, href: '/settings' },
];

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Only fetched once the palette has been opened, so the shortcut costs
  // nothing to a session that never uses it.
  const { data: agents } = useAgents();
  const { data: runs } = useRuns();
  const { data: documents } = useDocuments();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => !value);
      }
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActive(0);
    }
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const entries = [...PAGES];

    for (const agent of agents ?? []) {
      entries.push({
        id: `a-${agent.id}`,
        label: agent.name,
        hint: agent.model,
        group: 'Agents',
        icon: Bot,
        href: `/agents/${agent.id}`,
      });
    }

    for (const run of (runs ?? []).slice(0, 25)) {
      entries.push({
        id: `r-${run.id}`,
        label: run.input || '(no input)',
        hint: run.status,
        group: 'Recent runs',
        icon: FileText,
        href: `/runs/${run.id}`,
      });
    }

    for (const document of documents ?? []) {
      entries.push({
        id: `d-${document.id}`,
        label: document.title,
        hint: document.sourceType,
        group: 'Knowledge',
        icon: Database,
        href: '/knowledge',
      });
    }

    return entries;
  }, [agents, runs, documents]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands.slice(0, 30);

    return commands
      .filter(
        (command) =>
          command.label.toLowerCase().includes(needle) ||
          command.hint?.toLowerCase().includes(needle),
      )
      .slice(0, 30);
  }, [commands, query]);

  // Clamp the cursor whenever the result set shrinks under it.
  useEffect(() => setActive(0), [query]);

  const run = useCallback(
    (command: Command) => {
      setOpen(false);
      router.push(command.href);
    },
    [router],
  );

  if (!open) return null;

  const groups = results.reduce<Record<string, Command[]>>((acc, command) => {
    (acc[command.group] ??= []).push(command);
    return acc;
  }, {});

  let flatIndex = -1;

  return (
    <div className="fixed inset-0 z-[90]">
      <button
        type="button"
        aria-label="Close search"
        onClick={() => setOpen(false)}
        className="absolute inset-0 animate-fade-in bg-foreground/25 backdrop-blur-sm"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="animate-scale-in absolute left-1/2 top-[12vh] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-popover shadow-floating"
      >
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search agents, runs and pages…"
            aria-label="Search"
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((value) => Math.min(value + 1, results.length - 1));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((value) => Math.max(value - 1, 0));
              }
              if (event.key === 'Enter' && results[active]) {
                event.preventDefault();
                run(results[active]!);
              }
            }}
          />
          <kbd className="hidden shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:block">
            esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[min(24rem,60vh)] overflow-y-auto p-2">
          {results.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              Nothing matches “{query}”.
            </p>
          ) : (
            Object.entries(groups).map(([group, items]) => (
              <div key={group} className="mb-1">
                <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  {group}
                </p>
                {items.map((command) => {
                  flatIndex += 1;
                  const index = flatIndex;
                  const Icon = command.icon;
                  const isActive = index === active;

                  return (
                    <button
                      key={command.id}
                      type="button"
                      onMouseEnter={() => setActive(index)}
                      onClick={() => run(command)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                        isActive ? 'bg-accent' : 'hover:bg-accent/60',
                      )}
                    >
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm">{command.label}</span>
                      {command.hint ? (
                        <span className="shrink-0 truncate font-mono text-[11px] text-muted-foreground">
                          {command.hint}
                        </span>
                      ) : null}
                      {isActive ? (
                        <CornerDownLeft
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
