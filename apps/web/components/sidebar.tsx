'use client';

/**
 * Sidebar from roadmap Section 12:
 * "Agents, Conversations, Tasks, Tools, Integrations, Knowledge, Files, Runs,
 *  Automations, Settings."
 *
 * All ten entries are listed because Section 12 fixes the navigation. Entries
 * whose feature has not been built yet render disabled and labelled with the
 * build step (Section 16) that delivers them, so the shell is honest rather
 * than full of dead links.
 *
 * The ten are grouped into Build / Operate / Configure. Ten flat items is a
 * list you scan every time; three groups of three or four is a shape you learn
 * once and then navigate from muscle memory.
 */
import {
  Activity,
  Bot,
  CalendarClock,
  Database,
  FileText,
  FolderOpen,
  ListChecks,
  MessagesSquare,
  Plug,
  Settings,
  SquareStack,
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

interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * Section 12 fixes the ten destinations below. Overview is an eleventh, kept
 * outside the groups: it is a landing page rather than a section, and sign-in
 * used to drop people on /workspaces, which answers "which tenant am I in"
 * instead of "what is happening".
 */
const OVERVIEW: NavItem = { label: 'Overview', href: '/overview', icon: Activity };

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Build',
    items: [
      { label: 'Agents', href: '/agents', icon: Bot },
      { label: 'Tools', href: '/tools', icon: Wrench },
      { label: 'Knowledge', href: '/knowledge', icon: Database },
      { label: 'Integrations', href: '/integrations', icon: Plug },
    ],
  },
  {
    label: 'Operate',
    items: [
      { label: 'Runs', href: '/runs', icon: FileText },
      { label: 'Conversations', href: '/conversations', icon: MessagesSquare },
      { label: 'Tasks', href: '/tasks', icon: ListChecks },
      { label: 'Automations', href: '/automations', icon: CalendarClock },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { label: 'Files', href: '/files', icon: FolderOpen },
      // Not one of the ten Section 12 destinations, but the app is unusable
      // without a route to it: a new account has no workspace, and every
      // other page refuses to do anything until one exists.
      { label: 'Workspaces', href: '/workspaces', icon: SquareStack },
      { label: 'Settings', href: '/settings', icon: Settings },
    ],
  },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <nav className="glass flex h-full w-[248px] shrink-0 flex-col border-r border-border">
      <div className="flex h-16 shrink-0 items-center px-5">
        <Link
          href="/overview"
          onClick={onNavigate}
          className="group flex items-center gap-2.5 rounded-lg"
        >
          {/* The mark: a stack of layers, for a runtime built in tiers. */}
          <span className="relative grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground shadow-glow transition-transform duration-200 ease-out group-hover:scale-105">
            <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" aria-hidden>
              <path d="M12 3 4 7.5l8 4.5 8-4.5L12 3Z" fill="currentColor" fillOpacity="0.95" />
              <path
                d="m4 12 8 4.5 8-4.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity="0.6"
              />
              <path
                d="m4 16.5 8 4.5 8-4.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity="0.32"
              />
            </svg>
          </span>
          <span className="text-[15px] font-semibold tracking-[-0.02em]">agent-os</span>
        </Link>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-3 pb-4">
        <ul>
          <li>
            <NavLink item={OVERVIEW} pathname={pathname} onNavigate={onNavigate} />
          </li>
        </ul>

        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.13em] text-muted-foreground/70">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.href}>
                  <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="shrink-0 border-t border-border/70 px-5 py-3.5">
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          The model decides, the runtime executes.
        </p>
      </div>
    </nav>
  );
}

function NavLink({
  item,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;

  if (item.step !== undefined) {
    return (
      <span
        aria-disabled="true"
        title={`Arrives in build step ${item.step}`}
        className="flex cursor-not-allowed items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted-foreground/45"
      >
        <Icon className="size-[17px]" />
        <span className="flex-1">{item.label}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">
          Step {item.step}
        </span>
      </span>
    );
  }

  const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'group relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-all duration-150 ease-out',
        isActive
          ? 'bg-primary-subtle font-medium text-primary'
          : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
      )}
    >
      {/* The active marker is a bar on the rail, not a full-width fill — it
          survives scanning down the list without the eye catching on a slab. */}
      <span
        className={cn(
          'absolute -left-3 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-primary transition-all duration-200 ease-out',
          isActive ? 'opacity-100' : 'scale-y-0 opacity-0',
        )}
        aria-hidden
      />
      <Icon
        className={cn(
          'size-[17px] transition-transform duration-150 ease-out',
          !isActive && 'group-hover:scale-105',
        )}
      />
      {item.label}
    </Link>
  );
}
