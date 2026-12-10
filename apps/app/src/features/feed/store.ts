/**
 * Feed streams: the items each feed column has loaded so far. The backend
 * keeps the cursor; this store keeps what was delivered, the position the
 * user scrolled to, and loading state. Streams outlive the board view, so
 * switching boards and back is instant and keeps your place.
 */
import { create } from 'zustand';

import { api } from '@/lib/api';
import type { AccountId } from '@/lib/bindings/AccountId';
import type { Feed } from '@/lib/bindings/Feed';
import type { FeedId } from '@/lib/bindings/FeedId';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import type { ItemKey } from '@/lib/bindings/ItemKey';
import type { ProviderId } from '@/lib/bindings/ProviderId';
import { type IpcError, toIpcError } from '@/lib/ipc';

/** Items requested per batch. The backend may return a few more. */
export const BATCH_SIZE = 6;
/** Start loading the next batch this many items before the end. */
export const LOAD_AHEAD = 3;
/** Stop asking after this many batches in a row came back empty. */
export const MAX_EMPTY_BATCHES = 3;

export type StreamStatus = 'idle' | 'loading' | 'error';

export interface FeedStream {
  /** Identifies what the stream shows; a change starts a new stream. */
  signature: string;
  items: FeedItem[];
  /** Keys of items that are in the library. */
  saved: ReadonlySet<ItemKey>;
  status: StreamStatus;
  error: IpcError | null;
  exhausted: boolean;
  /** Items the backend skipped because of filters and dedupe. */
  hidden: number;
  /** Consecutive batches without a single item. */
  emptyBatches: number;
  /** The item on screen. */
  index: number;
  /**
   * New for every stream the store creates (refreshes included), never
   * reused, so responses meant for an earlier stream are dropped.
   */
  generation: number;
}

interface FeedsState {
  streams: Partial<Record<FeedId, FeedStream>>;
  /** Creates the feed's stream (or restarts it if the feed changed) and loads it. */
  ensure: (feed: Feed) => void;
  loadMore: (feedId: FeedId) => Promise<void>;
  refresh: (feedId: FeedId) => Promise<void>;
  /**
   * Loads again every failed stream of `provider` as `accountId`: they
   * share one provider session, so what fixed one fixes them all.
   */
  retryFailed: (provider: ProviderId, accountId: AccountId | null) => Promise<void>;
  /** Forgets the stream; the next `ensure` starts from scratch. */
  reset: (feedId: FeedId) => void;
  setIndex: (feedId: FeedId, index: number) => void;
  /** Marks an item saved or unsaved in every stream that shows it. */
  markSaved: (key: ItemKey, saved: boolean) => void;
  /**
   * Removes items matching `predicate` from every stream (e.g. a hidden
   * creator), or only from `feedId`'s.
   */
  removeWhere: (predicate: (item: FeedItem) => boolean, feedId?: FeedId) => void;
  /** Forgets every stream, e.g. after all data was deleted. */
  resetAll: () => void;
}

export function feedSignature(feed: Pick<Feed, 'provider' | 'source' | 'accountId'>): string {
  return JSON.stringify([feed.provider, feed.source, feed.accountId ?? null]);
}

let lastGeneration = 0;

function emptyStream(signature: string): FeedStream {
  lastGeneration += 1;
  const generation = lastGeneration;
  return {
    signature,
    items: [],
    saved: new Set(),
    status: 'idle',
    error: null,
    exhausted: false,
    hidden: 0,
    emptyBatches: 0,
    index: 0,
    generation,
  };
}

/** Whether the column should ask for more items now. */
export function wantsMore(stream: FeedStream): boolean {
  return (
    stream.status === 'idle' &&
    !stream.exhausted &&
    stream.emptyBatches < MAX_EMPTY_BATCHES &&
    stream.index >= stream.items.length - LOAD_AHEAD
  );
}

export const useFeeds = create<FeedsState>()((set, get) => {
  function patch(feedId: FeedId, change: Partial<FeedStream>): void {
    set((state) => {
      const stream = state.streams[feedId];
      return stream ? { streams: { ...state.streams, [feedId]: { ...stream, ...change } } } : state;
    });
  }

  async function fetchBatch(feedId: FeedId, refresh: boolean): Promise<void> {
    const before = get().streams[feedId];
    if (!before) return;
    const { generation } = before;
    patch(feedId, { status: 'loading', error: null });
    try {
      const batch = await api.feeds.next(feedId, BATCH_SIZE, refresh);
      const current = get().streams[feedId];
      if (current?.generation !== generation) return;
      const known = new Set(current.items.map((item) => item.key));
      const fresh = batch.items.filter((item) => !known.has(item.key));
      patch(feedId, {
        items: [...current.items, ...fresh],
        saved: new Set([...current.saved, ...batch.saved]),
        status: 'idle',
        exhausted: batch.exhausted,
        hidden: current.hidden + batch.hidden,
        emptyBatches: fresh.length === 0 ? current.emptyBatches + 1 : 0,
      });
    } catch (reason) {
      if (get().streams[feedId]?.generation !== generation) return;
      patch(feedId, { status: 'error', error: toIpcError(reason) });
    }
  }

  return {
    streams: {},

    ensure: (feed) => {
      const signature = feedSignature(feed);
      const stream = get().streams[feed.id];
      if (stream?.signature === signature) {
        if (stream.items.length === 0 && stream.status === 'idle' && wantsMore(stream)) {
          void fetchBatch(feed.id, false);
        }
        return;
      }
      set((state) => ({
        streams: {
          ...state.streams,
          [feed.id]: emptyStream(signature),
        },
      }));
      void fetchBatch(feed.id, false);
    },

    loadMore: async (feedId) => {
      const stream = get().streams[feedId];
      if (!stream || stream.status === 'loading') return;
      // An explicit retry clears the error and the empty-batch backoff.
      patch(feedId, { emptyBatches: stream.status === 'error' ? stream.emptyBatches : 0 });
      await fetchBatch(feedId, false);
    },

    refresh: async (feedId) => {
      const stream = get().streams[feedId];
      if (!stream) return;
      set((state) => ({
        streams: {
          ...state.streams,
          [feedId]: emptyStream(stream.signature),
        },
      }));
      await fetchBatch(feedId, true);
    },

    retryFailed: async (provider, accountId) => {
      const session = (signature: string) => {
        const [streamProvider, , streamAccount] = JSON.parse(signature) as [
          ProviderId,
          unknown,
          AccountId | null,
        ];
        return streamProvider === provider && streamAccount === accountId;
      };
      const failed = Object.entries(get().streams).filter(
        ([, stream]) => stream?.status === 'error' && session(stream.signature),
      );
      await Promise.all(failed.map(([feedId]) => fetchBatch(feedId, false)));
    },

    reset: (feedId) => {
      set((state) => {
        const { [feedId]: _dropped, ...rest } = state.streams;
        return { streams: rest };
      });
    },

    setIndex: (feedId, index) => {
      const stream = get().streams[feedId];
      if (!stream || stream.index === index) return;
      patch(feedId, { index });
    },

    markSaved: (key, saved) => {
      set((state) => {
        const streams = { ...state.streams };
        for (const [id, stream] of Object.entries(streams)) {
          if (!stream?.items.some((item) => item.key === key)) continue;
          const next = new Set(stream.saved);
          if (saved) next.add(key);
          else next.delete(key);
          streams[id] = { ...stream, saved: next };
        }
        return { streams };
      });
    },

    removeWhere: (predicate, feedId) => {
      set((state) => {
        const streams = { ...state.streams };
        for (const [id, stream] of Object.entries(streams)) {
          if (!stream || (feedId !== undefined && id !== feedId)) continue;
          const current = stream.items[stream.index];
          const items = stream.items.filter((item) => !predicate(item));
          if (items.length === stream.items.length) continue;
          // Stay on the same item, or the one that took its place.
          const kept = current ? items.indexOf(current) : -1;
          const index =
            kept >= 0
              ? kept
              : Math.min(
                  stream.items.slice(0, stream.index).filter((item) => !predicate(item)).length,
                  Math.max(0, items.length - 1),
                );
          streams[id] = { ...stream, items, index };
        }
        return { streams };
      });
    },
    resetAll: () => {
      // Responses still in flight find no stream and are dropped.
      set({ streams: {} });
    },
  };
});
