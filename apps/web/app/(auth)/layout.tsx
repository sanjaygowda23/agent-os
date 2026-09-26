import { Activity, ShieldCheck, Workflow } from 'lucide-react';
import type { ReactNode } from 'react';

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
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)]">
      {/* Form */}
      <div className="relative order-2 flex items-center justify-center overflow-hidden px-4 py-14 lg:order-1">
        <div className="aurora opacity-40 lg:hidden" aria-hidden />
        <div className="relative w-full max-w-[25rem] animate-slide-up">{children}</div>
      </div>

      {/* Pitch */}
      <aside className="relative order-1 hidden overflow-hidden border-l border-border bg-card lg:order-2 lg:flex lg:flex-col lg:justify-center">
        <div className="aurora" aria-hidden />
        <div className="grid-field absolute inset-0" aria-hidden />

        <div className="relative px-12 py-16">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground shadow-glow">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden>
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
            <span className="text-lg font-semibold tracking-[-0.02em]">agent-os</span>
          </div>

          <h2 className="mt-10 max-w-md text-[34px] font-semibold leading-[1.15] tracking-[-0.03em]">
            Agents you can actually watch work.
          </h2>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-muted-foreground">
            Give an agent tools, knowledge and a budget. Follow every step it takes, approve the
            ones that matter, and see what it cost — down to the fraction of a cent.
          </p>

          <ul className="mt-11 space-y-5">
            {[
              {
                icon: Workflow,
                title: 'Delegate the work',
                body: 'A supervisor splits a task across sub-agents and runs them in parallel.',
              },
              {
                icon: Activity,
                title: 'Watch it happen',
                body: 'Every plan, tool call and result streams into a live timeline.',
              },
              {
                icon: ShieldCheck,
                title: 'Stay in control',
                body: 'Gate the destructive steps behind your approval. Cancel anything, anytime.',
              },
            ].map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-3.5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-background/70 text-primary shadow-subtle">
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium">{title}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
