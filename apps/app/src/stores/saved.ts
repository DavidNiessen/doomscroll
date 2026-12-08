/**
 * What the user saved or unsaved in this session, by item key. Lists that
 * show saved state from a snapshot (the viewer, library and history pages)
 * read through this so a save, an undo or a rollback shows everywhere at
 * once, before the backend lists are refetched.
 */
import { create } from 'zustand';

import type { ItemKey } from '@/lib/bindings/ItemKey';

interface SavedState {
  overrides: Readonly<Record<ItemKey, boolean>>;
  set: (key: ItemKey, saved: boolean) => void;
  /** Forgets every change, e.g. after all data was deleted. */
  clear: () => void;
}

export const useSaved = create<SavedState>()((set) => ({
  overrides: {},
  set: (key, saved) => {
    set((state) => ({ overrides: { ...state.overrides, [key]: saved } }));
  },
  clear: () => {
    set({ overrides: {} });
  },
}));

/** Whether `key` is saved: the latest change this session, else `fallback`. */
export function useIsSaved(key: ItemKey, fallback: boolean): boolean {
  return useSaved((state) => state.overrides[key] ?? fallback);
}
