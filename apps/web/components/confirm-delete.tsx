'use client';

/**
 * A Delete button that asks once, in place.
 *
 * Deleting an agent takes its conversations, runs and tasks with it, and none
 * of the three deletes here can be undone. A second click in the same spot is
 * enough friction for that without a modal: the question appears where the
 * button was, so the eye does not have to travel, and Cancel is the obvious
 * way out. It disarms itself after a few seconds, so a Delete left armed does
 * not wait for a stray click later.
 */
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';

const DISARM_AFTER_MS = 6000;

export function ConfirmDelete({
  onConfirm,
  pending = false,
  label = 'Delete',
  question = 'Delete?',
  confirmLabel = 'Delete',
}: {
  onConfirm: () => void;
  pending?: boolean;
  label?: string;
  /** Says what is lost, e.g. "Delete this agent and its 4 conversations?" */
  question?: string;
  confirmLabel?: string;
}) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed || pending) return;
    const timer = setTimeout(() => setArmed(false), DISARM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [armed, pending]);

  if (!armed) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={(event) => {
          // Rows are often links; the click must not also open them.
          event.preventDefault();
          event.stopPropagation();
          setArmed(true);
        }}
        className="text-muted-foreground hover:text-destructive"
      >
        <Trash2 className="size-3.5" aria-hidden />
        {label}
      </Button>
    );
  }

  return (
    <span
      // Opaque, because in a row it can be wider than the space kept for it
      // and would otherwise print over the row's own text.
      className="flex items-center gap-1.5 self-stretch rounded-lg bg-card pl-2"
      role="group"
      aria-label={question}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <span className="text-xs text-muted-foreground">{question}</span>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        loading={pending}
        onClick={onConfirm}
        autoFocus
      >
        {confirmLabel}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => setArmed(false)}
      >
        Cancel
      </Button>
    </span>
  );
}
