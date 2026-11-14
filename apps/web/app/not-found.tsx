import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Wordmark } from '@/components/wordmark';

/**
 * A 404 that matches the rest of the product rather than Next's default.
 * Reached by a mistyped URL, or a link to something since deleted.
 *
 * Set like the public pages: the mark, one large line, one plain sentence,
 * two ways out. It sits on graphite because it is outside both the console
 * and the marketing shell, and should not pretend to be either.
 */
export default function NotFound() {
  return (
    <div className="ink-field flex min-h-screen flex-col px-5 py-8 sm:px-8">
      <Link href="/" className="-my-2.5 flex w-fit items-center gap-2.5 py-2.5">
        <Wordmark className="size-5 text-signal" />
        <span className="text-base font-semibold tracking-[-0.02em]">agent-os</span>
      </Link>

      <div className="my-auto max-w-2xl py-16">
        <h1 className="display-2">Nothing at this address.</h1>
        <p className="mt-6 max-w-md text-lg leading-relaxed text-muted-foreground">
          It may have been deleted, or it belongs to a workspace you are not a member of.
        </p>
        <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4">
          <Button size="lg" asChild>
            <Link href="/overview">Go to the console</Link>
          </Button>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center text-base text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            Home page
          </Link>
        </div>
      </div>
    </div>
  );
}
