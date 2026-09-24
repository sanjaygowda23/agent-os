'use client';

import { AlertTriangle, CheckCircle2, Info, Undo2, X } from 'lucide-react';
import { useEffect } from 'react';

import { useToastStore, type Toast, type ToastTone } from '@/stores/toast-store';
import { cn } from '@/lib/utils';

const TONES: Record<ToastTone, { icon: typeof Info; className: string }> = {
  success: { icon: CheckCircle2, className: 'border-success/25 text-success' },
  error: { icon: AlertTriangle, className: 'border-destructive/25 text-destructive' },
  info: { icon: Info, className: 'border-info/25 text-info' },
};

/**
 * Bottom-right, stacked, newest on top. Mounted once in the app layout.
 *
 * `aria-live="polite"` rather than `assertive`: a toast confirms something the
 * user just did, so interrupting whatever a screen reader is mid-sentence on
 * would be rude. Errors that genuinely block progress are still rendered
 * inline at the form, where they belong.
 */
export function Toaster() {
  const toasts = useToastStore((state) => state.toasts);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col-reverse gap-2"
    >
      {toasts.map((entry) => (
        <ToastRow key={entry.id} toast={entry} />
      ))}
    </div>
  );
}

function ToastRow({ toast }: { toast: Toast }) {
  const dismiss = useToastStore((state) => state.dismiss);
  const { icon: Icon, className } = TONES[toast.tone];

  useEffect(() => {
    if (!toast.duration) return;
    const timer = window.setTimeout(() => dismiss(toast.id), toast.duration);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.duration, dismiss]);

  return (
    <div
      role="status"
      className="animate-slide-up pointer-events-auto overflow-hidden rounded-xl border border-border bg-popover shadow-floating"
    >
      <div className="flex items-start gap-3 p-3.5">
        <span
          className={cn('grid size-7 shrink-0 place-items-center rounded-lg border', className)}
        >
          <Icon className="size-4" aria-hidden />
        </span>

        <div className="min-w-0 flex-1 pt-0.5">
          <p className="text-sm font-medium leading-snug">{toast.title}</p>
          {toast.description ? (
            <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">
              {toast.description}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {toast.onUndo ? (
            <button
              type="button"
              onClick={toast.onUndo}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-medium transition-colors hover:bg-accent"
            >
              <Undo2 className="size-3" aria-hidden />
              Undo
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            aria-label="Dismiss"
            className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      {/* A countdown, so an undo window has a visible deadline. */}
      {toast.duration ? (
        <span
          className={cn('block h-0.5 origin-left bg-current opacity-40', className)}
          style={{ animation: `toast-drain ${toast.duration}ms linear forwards` }}
          aria-hidden
        />
      ) : null}
    </div>
  );
}
