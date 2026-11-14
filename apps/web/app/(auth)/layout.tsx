import Link from 'next/link';
import type { ReactNode } from 'react';

import { CookieNotice } from '@/components/cookie-notice';
import { Wordmark } from '@/components/wordmark';

/** The product's three claims: delegate, watch, approve. */
const POINTS = [
  ['Delegate', 'A supervisor splits a task across sub-agents and runs them in parallel.'],
  ['Watch', 'Every plan, tool call and result streams into a live timeline.'],
  ['Decide', 'Steps that write wait for your approval. Cancel anything, at any time.'],
] as const;

/**
 * The signed-out shell.
 *
 * Two panels on a wide screen: the form on the left, and on the right the one
 * paragraph that says what this thing is. The three points are the product's
 * actual claims — delegate, watch, approve — not filler, because the first
 * screen is where someone decides whether the rest is worth their time.
 *
 * Below lg the right panel is dropped rather than stacked. On a phone the form
 * is the whole job.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
      {/* Form */}
      <div className="relative order-2 flex items-center justify-center overflow-hidden px-4 py-14 lg:order-1">
        <div className="relative w-full max-w-[25rem] animate-slide-up">{children}</div>
      </div>

      {/* Pitch */}
      <aside className="ink-field order-1 hidden lg:order-2 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Link href="/" className="flex items-center gap-2.5">
          <Wordmark className="size-5 text-signal" />
          <span className="text-base font-semibold tracking-[-0.02em]">agent-os</span>
        </Link>

        <div>
          <h2 className="text-[44px] font-semibold leading-none tracking-[-0.04em]">
            Agents that ask
            <br />
            before they act.
          </h2>
          <p className="mt-6 max-w-sm text-lg leading-relaxed">
            Follow every step a run takes, see what it cost, and decide the ones that write.
          </p>
        </div>

        <dl className="space-y-5">
          {POINTS.map(([title, body]) => (
            <div key={title} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4">
              <dt className="text-base font-semibold">{title}</dt>
              <dd className="text-base text-muted-foreground">{body}</dd>
            </div>
          ))}
        </dl>
      </aside>
      <CookieNotice />
    </div>
  );
}
