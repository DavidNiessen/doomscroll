import { useEffect, useRef } from 'react';

import { api } from '@/lib/api';
import type { BoardId } from '@/lib/bindings/BoardId';
import type { FeedId } from '@/lib/bindings/FeedId';
import type { ItemKey } from '@/lib/bindings/ItemKey';

/** Views shorter than this are scrolling past, not watching. */
export const MIN_WATCH_MS = 1500;

/**
 * Measures how long an item actually played while it was the active one
 * and reports the view to the backend when it stops being active.
 */
export function useWatchReport({
  itemKey,
  feedId,
  boardId,
  active,
  playing,
  ended,
}: {
  itemKey: ItemKey;
  /** Where it played; nothing when replayed from the library or history. */
  feedId?: FeedId | undefined;
  boardId?: BoardId | undefined;
  active: boolean;
  playing: boolean;
  ended: boolean;
}): void {
  const watched = useRef(0);
  const since = useRef<number | null>(null);
  const completed = useRef(false);

  useEffect(() => {
    if (ended) completed.current = true;
  }, [ended]);

  useEffect(() => {
    if (!active || !playing) return;
    since.current = performance.now();
    return () => {
      if (since.current !== null) watched.current += performance.now() - since.current;
      since.current = null;
    };
  }, [active, playing]);

  useEffect(() => {
    if (!active) return;
    watched.current = 0;
    completed.current = false;
    return () => {
      // Runs after the playing effect's cleanup, so the time is complete.
      const watchMs = Math.round(watched.current);
      if (watchMs < MIN_WATCH_MS && !completed.current) return;
      api.watch
        .record({
          itemKey,
          ...(feedId ? { feedId } : {}),
          ...(boardId ? { boardId } : {}),
          watchMs,
          completed: completed.current,
        })
        .catch((error: unknown) => {
          console.warn('could not record a view', error);
        });
    };
  }, [active, itemKey, feedId, boardId]);
}
