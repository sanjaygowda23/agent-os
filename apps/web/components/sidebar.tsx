'use client';

/**
 * Sidebar from roadmap Section 12:
 * "Agents, Conversations, Tasks, Tools, Integrations, Knowledge, Files, Runs,
 *  Automations, Settings."
 *
 * All ten entries are listed here because Section 12 fixes the navigation.
 * Entries whose feature has not been built yet are rendered disabled and
 * labelled with the build step (Section 16) that delivers them, so the shell
 * is honest rather than full of dead links.
 */
import {
  Bot,
  CalendarClock,
  Database,
  FileText,
  FolderOpen,
  ListChecks,
  MessagesSquare,
  Plug,
  Settings,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentType } from 'react';

import { cn } from '@/lib/utils';

interface NavItem {
  label: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  /** Build step (Section 16) that enables this entry; undefined = available. */
  step?: number;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Agents', href: '/agents', icon: Bot },
  { label: 'Conversations', href: '/conversations', icon: MessagesSquare },
  { label: 'Tasks', href: '/tasks', icon: ListChecks },
  { label: 'Tools', href: '/tools', icon: Wrench },
  { label: 'Integrations', href: '/integrations', icon: Plug },
  { label: 'Knowledge', href: '/knowledge', icon: Database },
  { label: 'Files', href: '/files', icon: FolderOpen },
  { label: 'Runs', href: '/runs', icon: FileText },
  { label: 'Automations', href: '/automations', icon: CalendarClock },
  { label: 'Settings', href: '/settings', icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <nav className="flex h-full w-60 shrink-0 flex-col border-r bg-card">
      <div className="border-b px-4 py-4">
        <Link href="/workspaces" className="text-sm font-semibold tracking-tight">
          agent-os
        </Link>
      </div>

      <ul className="flex-1 space-y-1 overflow-y-auto p-2">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);

          if (item.step !== undefined) {
            return (
              <li key={item.href}>
                <span
                  aria-disabled="true"
                  title={`Arrives in build step ${item.step}`}
                  className="flex cursor-not-allowed items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground/60"
                >
                  <Icon className="h-4 w-4" />
                  <span className="flex-1">{item.label}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">
                    Step {item.step}
                  </span>
                </span>
              </li>
            );
          }

          return (
            <li key={item.href}>
              <Link
                href={item.href}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors',
                  isActive
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
