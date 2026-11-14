'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';

const STORAGE_KEY = 'agent-os.cookies';

/**
 * The cookie notice.
 *
 * It is a notice, not a consent wall, because there is nothing to consent to:
 * the app sets one session cookie when you sign in and keeps your theme in
 * local storage. No analytics, no advertising, no third parties. A banner with
 * "Accept all" and "Manage preferences" over that would be theatre, so this
 * says what is stored, links to the detail, and goes away for good.
 *
 * Rendered only after mount: the answer lives in local storage, which the
 * server cannot see, and guessing would flash the notice at everyone who has
 * already dismissed it.
 */
export function CookieNotice() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      setOpen(localStorage.getItem(STORAGE_KEY) === null);
    } catch {
      // Storage is blocked. Showing a notice that cannot be dismissed for good
      // would follow the visitor to every page, so stay quiet.
    }
  }, []);

  if (!open) return null;

  const dismiss = () => {
    setOpen(false);
    try {
      localStorage.setItem(STORAGE_KEY, 'ok');
    } catch {
      // Dismissed for this page view only.
    }
  };

  return (
    <section
      aria-label="Cookie notice"
      className="animate-slide-up fixed inset-x-4 bottom-4 z-[60] rounded-lg bg-popover p-4 text-popover-foreground shadow-floating sm:inset-x-auto sm:left-6 sm:bottom-6 sm:max-w-sm"
    >
      <p className="text-sm font-medium">A session cookie, and only if you sign in.</p>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
        agent-os keeps a session cookie while you are signed in and remembers your theme on this
        device. There is no analytics and no advertising.
      </p>
      <div className="mt-3.5 flex items-center gap-2">
        <Button size="sm" onClick={dismiss}>
          Got it
        </Button>
        <Button size="sm" variant="ghost" asChild>
          <Link href="/cookies" onClick={dismiss}>
            What is stored
          </Link>
        </Button>
      </div>
    </section>
  );
}
