import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';

import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-colors',
  {
    variants: {
      tone: {
        neutral: 'border-border bg-muted text-muted-foreground',
        success: 'border-success/20 bg-success-subtle text-success',
        warning: 'border-warning/20 bg-warning-subtle text-warning',
        danger: 'border-destructive/20 bg-destructive-subtle text-destructive',
        info: 'border-info/20 bg-info-subtle text-info',
        brand: 'border-primary/20 bg-primary-subtle text-primary',
        outline: 'border-border bg-transparent text-muted-foreground',
        // Writes to the outside world: the landing page's orange marker,
        // with the words in ink so they stay readable at badge size.
        write:
          "border-border bg-card text-foreground before:size-1.5 before:bg-signal before:content-['']",
      },
      size: {
        sm: 'px-1.5 py-0.5 text-[10px] leading-4',
        default: 'px-2 py-0.5 text-xs leading-5',
      },
    },
    defaultVariants: { tone: 'neutral', size: 'default' },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, tone, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, size, className }))} {...props} />;
}

/**
 * One map for every status in the product.
 *
 * Before this existed, four pages each kept their own copy of a `STATUS_STYLES`
 * object and they had already drifted. Statuses from different resources share
 * a namespace here because they share a meaning: `ready`, `completed` and
 * `connected` are all "this worked", and a reader should not have to learn
 * three greens.
 */
const STATUS_TONES: Record<string, BadgeProps['tone']> = {
  // Runs
  completed: 'success',
  running: 'info',
  queued: 'neutral',
  failed: 'danger',
  cancelled: 'warning',
  awaiting_approval: 'warning',
  // Documents
  ready: 'success',
  processing: 'info',
  pending: 'neutral',
  // Integrations
  connected: 'success',
  unknown: 'neutral',
  // Approvals and tasks
  approved: 'success',
  rejected: 'danger',
  expired: 'warning',
  scheduled: 'info',
  paused: 'neutral',
};

export function statusTone(status: string): BadgeProps['tone'] {
  return STATUS_TONES[status] ?? 'neutral';
}

/** `awaiting_approval` should read as "Awaiting approval", not shout. */
export function statusLabel(status: string): string {
  const spaced = status.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export interface StatusBadgeProps extends Omit<BadgeProps, 'tone' | 'children'> {
  status: string;
  /** Adds a pulsing dot. Reserve it for states that are genuinely in motion. */
  live?: boolean;
}

export function StatusBadge({ status, live, className, ...props }: StatusBadgeProps) {
  const inMotion = live ?? (status === 'running' || status === 'processing');

  return (
    <Badge tone={statusTone(status)} className={cn('capitalize', className)} {...props}>
      {inMotion ? (
        <span className="pulse-dot inline-block size-1.5 rounded-full bg-current" aria-hidden />
      ) : null}
      {statusLabel(status)}
    </Badge>
  );
}

export { Badge, badgeVariants };
