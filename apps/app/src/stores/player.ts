/**
 * Playback state shared by every column: which feed has the audio focus,
 * mute and volume, and a global pause.
 */
import { create } from 'zustand';

import type { FeedId } from '@/lib/bindings/FeedId';

/** Why playback is held: the window is hidden, or a dialog wants attention. */
export type SuspendReason = 'hidden' | 'nudge';

interface PlayerState {
  /** The feed that plays sound and receives keyboard commands. */
  focusedFeedId: FeedId | null;
  muted: boolean;
  volume: number;
  /** Paused by the user (space bar, palette); overrides autoplay. */
  paused: boolean;
  /** Held for at least one reason, whatever the user chose. */
  suspended: boolean;
  suspendedFor: readonly SuspendReason[];
  /** Settings were applied once; later settings changes keep user choices. */
  initialized: boolean;
  focus: (id: FeedId | null) => void;
  setMuted: (muted: boolean) => void;
  toggleMuted: () => void;
  setVolume: (volume: number) => void;
  setPaused: (paused: boolean) => void;
  togglePaused: () => void;
  /** Adds or lifts one reason; playback resumes once none is left. */
  setSuspended: (reason: SuspendReason, suspended: boolean) => void;
  initialize: (defaults: { muted: boolean; volume: number }) => void;
}

export const usePlayer = create<PlayerState>()((set) => ({
  focusedFeedId: null,
  muted: true,
  volume: 1,
  paused: false,
  suspended: false,
  suspendedFor: [],
  initialized: false,
  focus: (focusedFeedId) => {
    set({ focusedFeedId });
  },
  setMuted: (muted) => {
    set({ muted });
  },
  toggleMuted: () => {
    set((state) => ({ muted: !state.muted }));
  },
  setVolume: (volume) => {
    const clamped = Math.min(1, Math.max(0, volume));
    set({ volume: clamped, ...(clamped > 0 ? { muted: false } : {}) });
  },
  setPaused: (paused) => {
    set({ paused });
  },
  togglePaused: () => {
    set((state) => ({ paused: !state.paused }));
  },
  setSuspended: (reason, suspended) => {
    set((state) => {
      if (state.suspendedFor.includes(reason) === suspended) return state;
      const suspendedFor = suspended
        ? [...state.suspendedFor, reason]
        : state.suspendedFor.filter((held) => held !== reason);
      return { suspendedFor, suspended: suspendedFor.length > 0 };
    });
  },
  initialize: ({ muted, volume }) => {
    set((state) => (state.initialized ? state : { muted, volume, initialized: true }));
  },
}));
