'use client';

import { LogOut, Menu, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { CommandPalette } from '@/components/command-palette';
import { Sidebar } from '@/components/sidebar';
import { Toaster } from '@/components/toaster';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { WorkspaceSwitcher } from '@/components/workspace-switcher';
import { signOut, useSession } from '@/lib/auth-client';
import { useWorkspaces } from '@/lib/workspaces';
import { useWorkspaceStore } from '@/stores/workspace-store';

export default function AppLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const [navOpen, setNavOpen] = useState(false);

  /**
   * Set while a deliberate sign-out is in flight.
   *
   * The guard below sends anyone without a session to /sign-in, which is right
   * for someone who typed an app URL while logged out — but during a sign-out
   * the session drops before the navigation lands, so the guard would race the
   * click and win, bouncing the user to the login form they just left.
   */
  const signingOut = useRef(false);

  const { data: workspaces } = useWorkspaces();
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const setActiveWorkspace = useWorkspaceStore((state) => state.setActiveWorkspace);

  useEffect(() => {
    if (signingOut.current) return;
    if (!isPending && !session) router.replace('/sign-in');
  }, [isPending, session, router]);

  /**
   * Make sure a workspace is selected, wherever the user landed.
   *
   * The selection lives in localStorage, so a fresh browser, a cleared one, or
   * a direct link to an inner page arrives with nothing set — and every page
   * is workspace-scoped, so they would all read "Select a workspace first"
   * with no way to recover. It belongs here, in the layout that wraps every
   * page, rather than on the one page a user might never visit.
   *
   * A stored id that is no longer in the list is also cleared or replaced: a
   * workspace can be deleted, access to it removed, or — the case that bit —
   * a different account can sign in on the same browser. localStorage
   * survives sign-out, so a new user with no workspaces of their own would
   * keep sending the previous account's id and get "Workspace not found" from
   * every request, while the UI looked perfectly normal because an id *was*
   * set.
   */
  useEffect(() => {
    if (!workspaces) return;

    // Loaded, and this account genuinely has none: drop whatever is stored
    // rather than leaving someone else's id in place.
    if (workspaces.length === 0) {
      if (activeWorkspaceId !== null) setActiveWorkspace(null);
      return;
    }

    const stillValid = workspaces.some((workspace) => workspace.id === activeWorkspaceId);
    if (stillValid) return;

    setActiveWorkspace(workspaces[0]!.id);
  }, [workspaces, activeWorkspaceId, setActiveWorkspace]);

  /* The phone drawer closes on Escape, as every overlay should. */
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navOpen]);

  if (isPending || !session) {
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden">
        <div className="aurora opacity-50" aria-hidden />
        <div className="relative flex items-center gap-3 text-sm text-muted-foreground">
          <span className="size-2 animate-pulse rounded-full bg-primary" aria-hidden />
          Signing you in…
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-surface">
      <CommandPalette />
      <Toaster />
      {/* Desktop rail. Below lg it becomes the drawer below. */}
      <div className="hidden lg:flex">
        <Sidebar />
      </div>

      {/* Mobile drawer. Rendered only when open so it cannot trap focus. */}
      {navOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setNavOpen(false)}
            className="absolute inset-0 animate-fade-in bg-foreground/25 backdrop-blur-sm"
          />
          <div className="absolute inset-y-0 left-0 animate-slide-down shadow-floating">
            <Sidebar onNavigate={() => setNavOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="icon-sm"
              className="lg:hidden"
              onClick={() => setNavOpen((value) => !value)}
              aria-label={navOpen ? 'Close navigation' : 'Open navigation'}
            >
              {navOpen ? <X /> : <Menu />}
            </Button>
            <WorkspaceSwitcher />
          </div>

          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <span
              className="hidden max-w-[16rem] truncate px-2 text-sm text-muted-foreground sm:inline"
              title={session.user.email}
            >
              {session.user.email}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => {
                signingOut.current = true;
                setActiveWorkspace(null);
                void signOut().then(() => router.replace('/'));
              }}
            >
              <LogOut />
            </Button>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="px-4 py-7 sm:px-6 lg:px-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
