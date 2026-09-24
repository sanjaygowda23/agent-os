'use client';

/**
 * Active workspace (roadmap Section 8: Zustand for client state).
 *
 * Only the id is held here — it is a UI selection, persisted so a reload keeps
 * the same workspace. The API re-verifies membership on every request, so a
 * stale or tampered value grants nothing.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface WorkspaceState {
  activeWorkspaceId: string | null;
  setActiveWorkspace: (id: string | null) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      activeWorkspaceId: null,
      setActiveWorkspace: (id) => set({ activeWorkspaceId: id }),
    }),
    { name: 'agent-os.active-workspace' },
  ),
);
