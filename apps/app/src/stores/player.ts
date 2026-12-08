/**
 * Playback state shared by every column: which feed is focused and which
 * one has the sound, mute and volume, and the global pauses.
 *
 * The focus and the sound are separate. The focused feed receives keyboard
 * commands and normally has the sound too. Locking the sound keeps it on
 * one feed while the focus moves on, so you can listen to one feed and
 * skip through another.
 */
import { create } from 'zustand';

import type { FeedId } from '@/lib/bindings/FeedId';

/** Why playback is held: the window is hidden, or a dialog wants attention. */
export type SuspendReason = 'hidden' | 'nudge';

/** Where the focus and the sound were, to hand them back later. */
export interface FocusSnapshot {
  focusedFeedId: FeedId | null;
  audioLockId: FeedId | null;
}

/**
 * A choice made for this session (speed, repeat). It holds only as long as
 * the default it replaced: changing a feed's speed in its settings starts
 * from the new one.
 */
export interface Override<T> {
  value: T;
  /** The default when the choice was made. */
  base: T;
}

/** The session's choice, or `base` when there is none for this default. */
export function overridden<T>(override: Override<T> | undefined, base: T): T {
  return override && override.base === base ? override.value : base;
}

interface PlayerState {
  /** The feed that receives keyboard commands; it has the sound unless it is locked elsewhere. */
  focusedFeedId: FeedId | null;
  /** The sound stays on this feed wherever the focus goes; `null` lets it follow the focus. */
  audioLockId: FeedId | null;
  /** Only the focused feed and the one with the sound play; every other feed pauses. */
  spotlight: boolean;
  muted: boolean;
  volume: number;
  /** Paused by the user (space bar, palette); overrides autoplay. */
  paused: boolean;
  /** Held for at least one reason, whatever the user chose. */
  suspended: boolean;
  suspendedFor: readonly SuspendReason[];
  /** Settings were applied once; later settings changes keep user choices. */
  initialized: boolean;
  /** Speeds chosen for this session, by feed (or the viewer). */
  rates: Readonly<Partial<Record<FeedId, Override<number>>>>;
  /** Whether videos repeat, chosen for this session, by feed (or the viewer). */
  loops: Readonly<Partial<Record<FeedId, Override<boolean>>>>;
  focus: (id: FeedId | null) => void;
  /** Keeps the sound on `id`, or lets it follow the focus again with `null`. */
  lockAudio: (id: FeedId | null) => void;
  /** Locks the sound to the focused feed, or unlocks it if it is locked there already. */
  toggleAudioLock: () => void;
  /** Focuses `id` and keeps the sound on it, unmuted: "listen only to this feed". */
  listen: (id: FeedId) => void;
  /**
   * Gives `id` the sound, unmuted, and the focus. A lock moves along, so the
   * sound stays where the user asked for it.
   */
  hear: (id: FeedId) => void;
  /** Takes the focus and the sound for `id` (the viewer); returns what to restore. */
  takeFocus: (id: FeedId) => FocusSnapshot;
  /** Hands the focus back from `id`, unless something else took it meanwhile. */
  restoreFocus: (id: FeedId, snapshot: FocusSnapshot) => void;
  setSpotlight: (spotlight: boolean) => void;
  toggleSpotlight: () => void;
  setMuted: (muted: boolean) => void;
  toggleMuted: () => void;
  setVolume: (volume: number) => void;
  /** Changes the volume by `delta` (−1–1). */
  stepVolume: (delta: number) => void;
  setPaused: (paused: boolean) => void;
  togglePaused: () => void;
  /** Adds or lifts one reason; playback resumes once none is left. */
  setSuspended: (reason: SuspendReason, suspended: boolean) => void;
  initialize: (defaults: { muted: boolean; volume: number }) => void;
  /** Plays `id` at `rate` for this session, instead of `base`. */
  setRate: (id: FeedId, rate: number, base: number) => void;
  /** Repeats videos of `id` or not for this session, instead of `base`. */
  setLoop: (id: FeedId, loop: boolean, base: boolean) => void;
}

type Snapshot = Pick<PlayerState, 'focusedFeedId' | 'audioLockId'>;

/** The feed that has the sound (when not muted). */
export function audioFeedId(state: Snapshot): FeedId | null {
  return state.audioLockId ?? state.focusedFeedId;
}

/** Plays even when the others pause: it is focused or has the sound. */
export function isAttended(state: Snapshot, id: FeedId): boolean {
  return state.focusedFeedId === id || audioFeedId(state) === id;
}

/** Volume changes snap to this grid, so repeated steps land on round values. */
const VOLUME_GRID = 0.05;

function clampVolume(volume: number): number {
  return Math.min(1, Math.max(0, Math.round(volume / VOLUME_GRID) * VOLUME_GRID));
}

export const usePlayer = create<PlayerState>()((set, get) => ({
  focusedFeedId: null,
  audioLockId: null,
  spotlight: false,
  muted: true,
  volume: 1,
  paused: false,
  suspended: false,
  suspendedFor: [],
  initialized: false,
  rates: {},
  loops: {},
  focus: (focusedFeedId) => {
    set({ focusedFeedId });
  },
  lockAudio: (audioLockId) => {
    set({ audioLockId });
  },
  toggleAudioLock: () => {
    set((state) => {
      if (!state.focusedFeedId) return state;
      return {
        audioLockId: state.audioLockId === state.focusedFeedId ? null : state.focusedFeedId,
      };
    });
  },
  listen: (id) => {
    set({ focusedFeedId: id, audioLockId: id, muted: false });
  },
  hear: (id) => {
    set((state) => ({
      focusedFeedId: id,
      audioLockId: state.audioLockId === null ? null : id,
      muted: false,
    }));
  },
  takeFocus: (id) => {
    const { focusedFeedId, audioLockId } = get();
    set({ focusedFeedId: id, audioLockId: null });
    return { focusedFeedId, audioLockId };
  },
  restoreFocus: (id, snapshot) => {
    set((state) => (state.focusedFeedId === id ? snapshot : state));
  },
  setSpotlight: (spotlight) => {
    set({ spotlight });
  },
  toggleSpotlight: () => {
    set((state) => ({ spotlight: !state.spotlight }));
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
  stepVolume: (delta) => {
    get().setVolume(clampVolume(get().volume + delta));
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
  setRate: (id, value, base) => {
    set((state) => ({ rates: { ...state.rates, [id]: { value, base } } }));
  },
  setLoop: (id, value, base) => {
    set((state) => ({ loops: { ...state.loops, [id]: { value, base } } }));
  },
}));
