/**
 * UI state that is not server data: sidebar, open dialogs and the last
 * board, persisted in local storage where it makes sense.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { BoardId } from '@/lib/bindings/BoardId';
import type { FeedId } from '@/lib/bindings/FeedId';

/** The modal dialog currently open; at most one at a time. */
export type DialogState =
  | { kind: 'createBoard' }
  | { kind: 'renameBoard'; boardId: BoardId }
  | { kind: 'deleteBoard'; boardId: BoardId }
  | { kind: 'addFeed'; boardId: BoardId }
  | { kind: 'editFeed'; boardId: BoardId; feedId: FeedId }
  | { kind: 'shortcuts' }
  | { kind: 'palette' };

interface UiState {
  sidebarCollapsed: boolean;
  lastBoardId: BoardId | null;
  dialog: DialogState | null;
  /** A feed shown alone, filling the board ("focus mode"). */
  soloFeedId: FeedId | null;
  toggleSidebar: () => void;
  setLastBoard: (id: BoardId | null) => void;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;
  setSolo: (id: FeedId | null) => void;
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      lastBoardId: null,
      dialog: null,
      soloFeedId: null,
      toggleSidebar: () => {
        set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed }));
      },
      setLastBoard: (lastBoardId) => {
        set({ lastBoardId });
      },
      openDialog: (dialog) => {
        set({ dialog });
      },
      closeDialog: () => {
        set({ dialog: null });
      },
      setSolo: (soloFeedId) => {
        set({ soloFeedId });
      },
    }),
    {
      name: 'doomscroll.ui',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        lastBoardId: state.lastBoardId,
      }),
    },
  ),
);
