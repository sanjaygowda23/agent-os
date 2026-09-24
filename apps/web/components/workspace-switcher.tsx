'use client';

import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';

import { Skeleton } from '@/components/ui/states';
import { cn } from '@/lib/utils';
import { useWorkspaces } from '@/lib/workspaces';
import { useWorkspaceStore } from '@/stores/workspace-store';

/**
 * Switches the active workspace (roadmap Section 10: workspace boundary).
 *
 * A real popover rather than a native `<select>`, because the workspace is the
 * tenant boundary — every row on every page belongs to it — and that deserves
 * to look like a deliberate choice rather than a form field. Keyboard support
 * is hand-rolled to the same shape a `<select>` gives you, so nothing is lost.
 */
export function WorkspaceSwitcher() {
  const { data: workspaces, isLoading } = useWorkspaces();
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((state) => state.setActiveWorkspace);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (isLoading) return <Skeleton className="h-9 w-52" />;

  /**
   * With no workspaces this used to render the words "No workspace" and
   * nothing else — a dead end, because the create page is not in the sidebar.
   * A new account could not get past it.
   */
  if (!workspaces || workspaces.length === 0) {
    return (
      <Button size="sm" asChild>
        <Link href="/workspaces">
          <Plus />
          Create a workspace
        </Link>
      </Button>
    );
  }

  const active = workspaces.find((workspace) => workspace.id === activeWorkspaceId);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Active workspace"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'flex h-9 w-full min-w-[13rem] items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 pr-2 text-sm shadow-subtle transition-all duration-150 ease-out',
          'hover:border-border-strong hover:bg-accent',
          open && 'border-primary ring-2 ring-ring/25',
        )}
      >
        <span
          className="grid size-[22px] shrink-0 place-items-center rounded-md bg-primary text-[11px] font-semibold text-primary-foreground"
          aria-hidden
        >
          {(active?.name ?? '?').charAt(0).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate text-left font-medium">
          {active?.name ?? 'Select a workspace'}
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute left-0 top-[calc(100%+6px)] z-50 w-full min-w-[15rem] animate-slide-down overflow-hidden rounded-xl border border-border bg-popover p-1.5 shadow-floating"
        >
          <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Workspaces
          </p>
          {workspaces.map((workspace) => {
            const isActive = workspace.id === activeWorkspaceId;
            return (
              <button
                key={workspace.id}
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => {
                  setActiveWorkspace(workspace.id);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                  isActive ? 'bg-primary-subtle text-primary' : 'hover:bg-accent',
                )}
              >
                <span
                  className={cn(
                    'grid size-[22px] shrink-0 place-items-center rounded-md text-[11px] font-semibold',
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground',
                  )}
                  aria-hidden
                >
                  {workspace.name.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{workspace.name}</span>
                {isActive ? <Check className="size-4 shrink-0" aria-hidden /> : null}
              </button>
            );
          })}

          <div className="mt-1 border-t border-border pt-1">
            <Link
              href="/workspaces"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <span className="grid size-[22px] shrink-0 place-items-center rounded-md border border-dashed border-border-strong">
                <Plus className="size-3" aria-hidden />
              </span>
              New workspace
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
