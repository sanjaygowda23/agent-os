'use client';

import { AlertTriangle, Home, RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';

/**
 * What a route shows when its tree threw.
 *
 * Without a boundary React unmounts everything and leaves a blank white page —
 * no nav, no way back except retyping the URL. One malformed row should not
 * cost the whole application.
 *
 * `reset()` re-renders the segment without a full reload, so a transient
 * failure (a request that raced, a value that was briefly null) recovers with
 * one click and keeps the client-side cache warm.
 */
export function ErrorPanel({
  error,
  reset,
  homeHref = '/',
}: {
  error: Error & { digest?: string };
  reset: () => void;
  homeHref?: string;
}) {
  useEffect(() => {
    // The digest is all the server gives us in production, so log both.
    console.error('Route error:', error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-md text-center">
        <span className="mx-auto grid size-12 place-items-center rounded-xl border border-destructive/25 bg-destructive-subtle text-destructive">
          <AlertTriangle className="size-6" aria-hidden />
        </span>

        <h1 className="mt-6 text-[22px] font-semibold tracking-[-0.022em]">Something broke here</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          This page failed to render. The rest of the app is still fine — try again, and if it keeps
          happening the message below is the useful part.
        </p>

        {error.message ? (
          <pre className="mt-5 max-h-32 overflow-auto rounded-lg border border-border bg-surface p-3 text-left font-mono text-xs leading-relaxed text-muted-foreground">
            {error.message}
            {error.digest ? `\n\ndigest: ${error.digest}` : ''}
          </pre>
        ) : null}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
          <Button onClick={reset}>
            <RotateCw />
            Try again
          </Button>
          <Button variant="outline" asChild>
            <Link href={homeHref}>
              <Home />
              Go back
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
