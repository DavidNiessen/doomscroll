/**
 * The scrolling session: how long the app has been in front of the user.
 * Time only counts while the window is visible; a long absence starts a
 * new session. Visible stretches are reported to the backend as usage
 * segments, which feed the wellbeing statistics and the daily limit.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { create } from 'zustand';

import { api } from '@/lib/api';
import type { BoardId } from '@/lib/bindings/BoardId';
import { keys } from '@/lib/queries';

/** Away for this long and the next visit is a new session. */
export const SESSION_GAP_MS = 10 * 60_000;
/** Usage is sent to the backend at least this often. */
const FLUSH_INTERVAL_MS = 60_000;
/** Longer gaps between ticks (sleep, a frozen tab) do not count. */
const MAX_TICK_MS = 5_000;
/** Shorter segments are dropped as noise. */
const MIN_SEGMENT_MS = 1_000;

interface SessionState {
  /** When the current session began; identifies it. */
  startedAt: number;
  /** Visible time in the current session. */
  activeMs: number;
  /** Visible time today that the backend does not know about yet. */
  unreportedMs: number;
  /** When the current unreported segment started, if visible. */
  segmentStart: number | null;
  lastTick: number;
  hiddenAt: number | null;
  /** The board on screen, attributed in usage statistics. */
  boardId: BoardId | null;
  setBoard: (id: BoardId | null) => void;
}

export const useSession = create<SessionState>()((set) => ({
  startedAt: Date.now(),
  activeMs: 0,
  unreportedMs: 0,
  segmentStart: null,
  lastTick: Date.now(),
  hiddenAt: null,
  boardId: null,
  setBoard: (boardId) => {
    set({ boardId });
  },
}));

/**
 * Brings what was loaded from the backend up to date after a segment was
 * recorded. Resolves once today's total includes the segment.
 */
let refreshUsage: () => Promise<void> = () => Promise.resolve();

/** Sends the open segment to the backend and starts a new one at `now`. */
function flush(now: number, keepOpen: boolean): void {
  const { segmentStart, boardId } = useSession.getState();
  if (segmentStart !== null && now - segmentStart >= MIN_SEGMENT_MS) {
    const start = segmentStart;
    void api.usage
      .record(start, now, boardId)
      .then(refreshUsage)
      .then(() => {
        // Only now, so today's total never briefly misses the segment.
        useSession.setState((state) => ({
          unreportedMs: Math.max(0, state.unreportedMs - (now - start)),
        }));
      })
      .catch((error: unknown) => {
        console.warn('could not record usage', error);
      });
  }
  useSession.setState({ segmentStart: keepOpen ? now : null });
}

function tick(now: number): void {
  useSession.setState((state) => {
    const delta = Math.min(Math.max(0, now - state.lastTick), MAX_TICK_MS);
    return {
      activeMs: state.activeMs + delta,
      unreportedMs: state.unreportedMs + delta,
      lastTick: now,
    };
  });
}

function onHidden(now: number): void {
  tick(now);
  flush(now, false);
  useSession.setState({ hiddenAt: now });
}

function onVisible(now: number): void {
  const { hiddenAt } = useSession.getState();
  const newSession = hiddenAt !== null && now - hiddenAt >= SESSION_GAP_MS;
  useSession.setState((state) => ({
    startedAt: newSession ? now : state.startedAt,
    activeMs: newSession ? 0 : state.activeMs,
    hiddenAt: null,
    lastTick: now,
    segmentStart: now,
  }));
}

/** Runs the session clock; mount once at the root. */
export function useSessionClock(): void {
  const client = useQueryClient();
  useEffect(() => {
    refreshUsage = async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.today }),
        client.invalidateQueries({ queryKey: keys.statsAll }),
      ]);
    };
    return () => {
      refreshUsage = () => Promise.resolve();
    };
  }, [client]);

  useEffect(() => {
    if (document.visibilityState === 'visible') onVisible(Date.now());
    else useSession.setState({ hiddenAt: Date.now() });

    const onChange = () => {
      if (document.visibilityState === 'visible') onVisible(Date.now());
      else onHidden(Date.now());
    };
    const ticker = window.setInterval(() => {
      if (document.visibilityState === 'visible') tick(Date.now());
    }, 1000);
    const flusher = window.setInterval(() => {
      if (document.visibilityState === 'visible') flush(Date.now(), true);
    }, FLUSH_INTERVAL_MS);
    const onUnload = () => {
      onHidden(Date.now());
    };

    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('pagehide', onUnload);
    return () => {
      window.clearInterval(ticker);
      window.clearInterval(flusher);
      document.removeEventListener('visibilitychange', onChange);
      window.removeEventListener('pagehide', onUnload);
      flush(Date.now(), false);
    };
  }, []);
}

/** Keeps the session's board attribution in sync while a board is shown. */
export function useSessionBoard(boardId: BoardId): void {
  useEffect(() => {
    // Close the previous board's segment before attributing the new one.
    flush(Date.now(), document.visibilityState === 'visible');
    useSession.getState().setBoard(boardId);
    return () => {
      flush(Date.now(), document.visibilityState === 'visible');
      useSession.getState().setBoard(null);
    };
  }, [boardId]);
}
