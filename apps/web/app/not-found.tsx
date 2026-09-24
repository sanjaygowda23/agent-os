import { Home, SearchX } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';

/**
 * A 404 that matches the rest of the product rather than Next's default.
 * Reached by a mistyped URL, or a link to something since deleted.
 */
export default function NotFound() {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4">
      <div className="aurora opacity-40" aria-hidden />
      <div className="relative w-full max-w-md text-center">
        <span className="mx-auto grid size-12 place-items-center rounded-xl border border-border bg-card text-muted-foreground shadow-subtle">
          <SearchX className="size-6" aria-hidden />
        </span>
        <h1 className="mt-6 text-[22px] font-semibold tracking-[-0.022em]">Page not found</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          That URL does not match anything here. It may have been deleted, or belong to a workspace
          you are not a member of.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
          <Button asChild>
            <Link href="/overview">
              <Home />
              Go to the console
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/">Home page</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
