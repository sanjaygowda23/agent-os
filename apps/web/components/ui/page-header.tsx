'use client';

import { useEffect, type ReactNode } from 'react';

import { Rolling } from '@/components/ui/rolling';
import { cn } from '@/lib/utils';

/**
 * The top of every page: an eyebrow, a title, a sentence of orientation, and
 * the page's primary action on the right.
 *
 * Having one component for this is what keeps fourteen pages feeling like one
 * product — the previous hand-rolled `<div><h1/><p/></div>` blocks had already
 * drifted in size and spacing.
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  useDocumentTitle(title);

  return (
    <header className={cn('flex flex-wrap items-start justify-between gap-4', className)}>
      <div className="min-w-0 space-y-2">
        {/*
          The section the page belongs to, set as a breadcrumb in sentence case
          rather than tracked capitals: the same information, without the
          small-caps label every generated dashboard puts above its titles.
        */}
        <h1 className="text-[30px] font-semibold leading-tight tracking-[-0.03em] text-foreground">
          {eyebrow ? (
            <span className="mb-1 block text-sm font-normal tracking-normal text-muted-foreground">
              {eyebrow}
            </span>
          ) : null}
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/**
 * Names the browser tab after the page, "Agents · agent-os".
 *
 * Console pages are client components, which cannot export Next's metadata,
 * so every one of them used to share the root title "agent-os" and a row of
 * open tabs could not be told apart. Pages with their own header (a run, an
 * agent) call this directly.
 */
export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = `${title} · agent-os`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

/** A labelled number. Used in the metric strips above lists. */
export function Stat({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-lg bg-card px-4 py-3.5',
        className,
      )}
    >
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-2xl font-semibold tracking-[-0.025em] text-foreground">
        {/* Figures roll to new values so a change is seen, not just shown. */}
        {typeof value === 'string' || typeof value === 'number' ? <Rolling value={value} /> : value}
      </p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
