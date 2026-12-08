/**
 * Where self-updating stands, for the About page and the reminder that a
 * new version is out. Only builds that can update themselves use it; see
 * `AppInfo.updates`.
 */
import { listen } from '@tauri-apps/api/event';
import { create } from 'zustand';

import { api, EVENTS } from '@/lib/api';
import type { UpdateInfo } from '@/lib/bindings/UpdateInfo';
import type { UpdateProgress } from '@/lib/bindings/UpdateProgress';

export type UpdateStatus =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'upToDate'; checkedAt: number }
  | { status: 'available'; update: UpdateInfo }
  | { status: 'downloading'; update: UpdateInfo; progress: UpdateProgress | null }
  /** Installed; it takes effect when the app starts again. */
  | { status: 'ready'; update: UpdateInfo }
  | { status: 'failed'; during: 'check' | 'install' };

interface UpdateState {
  state: UpdateStatus;
  /** The newest version the user was told about, so it is said once. */
  announced: string | null;
  /**
   * Looks for a new version. A `quiet` check, the automatic kind, leaves
   * no trace when it fails, and none of them interrupts an install.
   */
  check: (options?: { quiet?: boolean }) => Promise<UpdateInfo | null>;
  install: () => Promise<void>;
  restart: () => Promise<void>;
  markAnnounced: (version: string) => void;
}

const busy = (state: UpdateStatus) =>
  state.status === 'checking' || state.status === 'downloading' || state.status === 'ready';

export const useUpdates = create<UpdateState>()((set, get) => ({
  state: { status: 'idle' },
  announced: null,

  check: async ({ quiet = false } = {}) => {
    const before = get().state;
    if (busy(before)) return null;
    set({ state: { status: 'checking' } });
    try {
      const update = await api.updates.check();
      set({
        state: update
          ? { status: 'available', update }
          : { status: 'upToDate', checkedAt: Date.now() },
      });
      return update;
    } catch {
      set({ state: quiet ? before : { status: 'failed', during: 'check' } });
      return null;
    }
  },

  install: async () => {
    const current = get().state;
    if (current.status !== 'available') return;
    const { update } = current;
    set({ state: { status: 'downloading', update, progress: null } });
    const stop = await listen<UpdateProgress>(EVENTS.updateProgress, ({ payload }) => {
      const state = get().state;
      if (state.status === 'downloading') set({ state: { ...state, progress: payload } });
    });
    try {
      await api.updates.install();
      set({ state: { status: 'ready', update } });
    } catch {
      set({ state: { status: 'failed', during: 'install' } });
    } finally {
      stop();
    }
  },

  restart: async () => {
    await api.updates.restart();
  },

  markAnnounced: (version) => {
    set({ announced: version });
  },
}));

/** How much of a download is done, from 0 to 1, when its size is known. */
export function downloadedFraction(progress: UpdateProgress | null): number | null {
  if (!progress?.total) return null;
  return Math.min(1, progress.downloaded / progress.total);
}
