'use client';

/**
 * Transient notifications (client state, so Zustand — consistent with the
 * workspace store rather than a second state library).
 *
 * The product had no feedback channel at all: a successful mutation was
 * silent, so deleting a document looked identical to nothing happening, and
 * errors only ever appeared inline next to the form that caused them.
 *
 * `undo` is a client-side window rather than a soft delete. The caller defers
 * its mutation for `UNDO_MS` and cancels if the toast is dismissed, which
 * keeps the whole feature inside the frontend — no schema column, no API
 * change, and nothing to reconcile if the tab closes mid-window.
 */
import { create } from 'zustand';

export type ToastTone = 'success' | 'error' | 'info';

export interface Toast {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
  /** Present only on an undoable action; rendered as a button. */
  onUndo?: () => void;
  /** Milliseconds before it dismisses itself. 0 keeps it until dismissed. */
  duration: number;
}

export const UNDO_MS = 5_000;

interface ToastState {
  toasts: Toast[];
  push: (toast: Omit<Toast, 'id' | 'duration'> & { duration?: number }) => string;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>()((set) => ({
  toasts: [],

  push: (toast) => {
    const id = Math.random().toString(36).slice(2);
    const duration = toast.duration ?? (toast.tone === 'error' ? 8_000 : 4_000);

    set((state) => ({
      // Newest first, and capped — a failing loop should not paper the screen.
      toasts: [{ ...toast, id, duration }, ...state.toasts].slice(0, 4),
    }));

    return id;
  },

  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));

/** Convenience wrappers, so call sites read as sentences. */
export const toast = {
  success: (title: string, description?: string) =>
    useToastStore.getState().push({ tone: 'success', title, description }),
  error: (title: string, description?: string) =>
    useToastStore.getState().push({ tone: 'error', title, description }),
  info: (title: string, description?: string) =>
    useToastStore.getState().push({ tone: 'info', title, description }),

  /**
   * Show an undoable action and run `commit` once the window closes.
   * Returns nothing: the caller's work is done when this is called.
   */
  undoable: (title: string, commit: () => void, description?: string) => {
    let cancelled = false;

    const id = useToastStore.getState().push({
      tone: 'info',
      title,
      description,
      duration: UNDO_MS,
      onUndo: () => {
        cancelled = true;
        useToastStore.getState().dismiss(id);
      },
    });

    window.setTimeout(() => {
      if (!cancelled) commit();
    }, UNDO_MS);
  },
};
