import { useSuspenseQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';
import type { MediaHandle } from '@/features/player/types';
import { api } from '@/lib/api';
import type { BoardId } from '@/lib/bindings/BoardId';
import type { Feed } from '@/lib/bindings/Feed';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import { feedTitle } from '@/lib/labels';
import { settingsQuery } from '@/lib/queries';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';

import { useItemActions } from './actions';
import { columns } from './columns';
import { FeedEnd } from './FeedEnd';
import { FeedHeader, type FeedHeaderProps } from './FeedHeader';
import { ItemView } from './ItemView';
import { feedSignature, useFeeds, wantsMore } from './store';

const NO_ITEMS: readonly FeedItem[] = [];

/** Items this far from the current one render their poster. */
const POSTER_RANGE = 2;

/** The URLs worth preloading for an item: its media start and poster. */
function prefetchUrls(item: FeedItem): string[] {
  const urls: string[] = [];
  if (item.media.kind === 'video' && item.media.variants[0]) urls.push(item.media.variants[0].url);
  if (item.media.kind === 'images' && item.media.images[0]) urls.push(item.media.images[0].url);
  if (item.thumbnail) urls.push(item.thumbnail.url);
  return urls;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface FeedColumnProps extends Pick<
  FeedHeaderProps,
  'position' | 'canMoveLeft' | 'canMoveRight' | 'onMove' | 'onRemove'
> {
  feed: Feed;
  boardId: BoardId;
  /** On screen; columns scrolled out of view pause. */
  visible: boolean;
  /** Keep the next item's player loaded (costs a decoder per column). */
  preloadNext: boolean;
  className?: string;
}

/** One feed: a vertical, snapping stream of items with its own header. */
export function FeedColumn({
  feed,
  boardId,
  visible,
  preloadNext,
  position,
  canMoveLeft,
  canMoveRight,
  onMove,
  onRemove,
  className,
}: FeedColumnProps) {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const stream = useFeeds((state) => state.streams[feed.id]);
  const ensure = useFeeds((state) => state.ensure);
  const loadMore = useFeeds((state) => state.loadMore);
  const refresh = useFeeds((state) => state.refresh);
  const setIndex = useFeeds((state) => state.setIndex);
  const focused = usePlayer((state) => state.focusedFeedId === feed.id);
  const focus = usePlayer((state) => state.focus);
  const globalPaused = usePlayer((state) => state.paused);
  const suspended = usePlayer((state) => state.suspended);
  const openDialog = useUi((state) => state.openDialog);
  const solo = useUi((state) => state.soloFeedId === feed.id);
  const setSolo = useUi((state) => state.setSolo);
  const actions = useItemActions();
  const scroller = useRef<HTMLDivElement>(null);
  const handle = useRef<MediaHandle | null>(null);
  const prefetched = useRef(new Set<string>());
  // The index the user paused at; moving on resumes playback.
  const [pausedAt, setPausedAt] = useState<number | null>(null);

  const items = stream?.items ?? NO_ITEMS;
  const index = stream?.index ?? 0;
  const userPaused = pausedAt === index;
  const signature = feedSignature(feed);
  const autoAdvance = feed.options.autoAdvance ?? settings.playback.autoAdvance;
  const playing =
    visible &&
    !globalPaused &&
    !suspended &&
    !userPaused &&
    (settings.playback.autoplay || focused);

  useEffect(() => {
    ensure(feed);
    // `signature` captures everything that makes the stream different.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensure, feed.id, signature]);

  useEffect(() => {
    if (stream && wantsMore(stream)) void loadMore(feed.id);
  }, [stream, loadMore, feed.id]);

  useEffect(() => {
    if (!settings.media.prefetchCount) return;
    const urls = items
      .slice(index + 1, index + 1 + settings.media.prefetchCount)
      .flatMap(prefetchUrls)
      .filter((url) => !prefetched.current.has(url));
    if (urls.length === 0) return;
    for (const url of urls) prefetched.current.add(url);
    api.media.prefetch(urls).catch(() => undefined);
  }, [items, index, settings.media.prefetchCount]);

  const scrollToIndex = useCallback((target: number, smooth: boolean) => {
    const element = scroller.current;
    if (!element || element.clientHeight === 0) return;
    element.scrollTo({
      top: target * element.clientHeight,
      behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'instant',
    });
  }, []);

  // Keep the scroll position on the current item when it was not the user
  // who moved: items removed or added before the end slot (browsers re-snap
  // to the previously snapped slot), a refresh, or a shortcut.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || element.clientHeight === 0) return;
    if (Math.round(element.scrollTop / element.clientHeight) !== index) {
      scrollToIndex(index, false);
    }
  }, [index, items.length, stream?.generation, scrollToIndex]);

  // Keep the current item aligned when the column is resized.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const latest = useFeeds.getState().streams[feed.id]?.index ?? 0;
      element.scrollTo({ top: latest * element.clientHeight, behavior: 'instant' });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [feed.id]);

  // Where a smooth scroll started by a shortcut is heading, so repeated
  // presses keep counting from there instead of from where it is now.
  const target = useRef<number | null>(null);

  const frame = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const element = scroller.current;
      if (!element || element.clientHeight === 0) return;
      const next = Math.round(element.scrollTop / element.clientHeight);
      if (next === target.current) target.current = null;
      // The slot after the last item counts as a position too.
      setIndex(feed.id, Math.min(Math.max(0, next), items.length));
    });
  };

  /** Scrolls `delta` items from the current (or already targeted) one. */
  const step = useCallback(
    (delta: number) => {
      const latest = useFeeds.getState().streams[feed.id];
      if (!latest) return;
      const from = target.current ?? latest.index;
      const to = Math.min(Math.max(0, from + delta), latest.items.length);
      target.current = to === latest.index ? null : to;
      scrollToIndex(to, true);
    },
    [feed.id, scrollToIndex],
  );

  const next = useCallback(() => {
    step(1);
  }, [step]);

  const onEnded = useCallback(() => {
    if (autoAdvance) next();
  }, [autoAdvance, next]);

  const togglePause = useCallback(() => {
    const at = useFeeds.getState().streams[feed.id]?.index ?? 0;
    setPausedAt((paused) => (paused === at ? null : at));
  }, [feed.id]);

  /** The item on screen right now, read fresh for shortcuts. */
  const currentItem = useCallback(() => {
    const latest = useFeeds.getState().streams[feed.id];
    const item = latest?.items[latest.index];
    return item ? { item, saved: latest.saved.has(item.key) } : null;
  }, [feed.id]);

  // Shortcuts and the palette reach this column through the registry.
  useEffect(
    () =>
      columns.register(feed.id, {
        next,
        previous: () => {
          step(-1);
        },
        togglePause,
        seekBy: (delta) => {
          const media = handle.current;
          if (media) media.seek(Math.max(0, media.time() + delta));
        },
        toggleSave: () => {
          const current = currentItem();
          if (current) void actions.setSaved(current.item, !current.saved);
        },
        openOriginal: () => {
          const current = currentItem();
          if (current) actions.openOriginal(current.item);
        },
        refresh: () => {
          void refresh(feed.id);
        },
        reveal: () => {
          scroller.current?.parentElement?.scrollIntoView({
            behavior: prefersReducedMotion() ? 'instant' : 'smooth',
            inline: 'nearest',
            block: 'nearest',
          });
        },
      }),
    [feed.id, next, step, togglePause, currentItem, actions, refresh],
  );

  return (
    <section
      aria-label={feedTitle(t, feed)}
      data-feed-id={feed.id}
      data-focused={focused || undefined}
      className={cn('bg-bg flex min-h-0 min-w-0 flex-col', className)}
      onPointerEnter={() => {
        if (settings.playback.audioFocus === 'hover') focus(feed.id);
      }}
      onPointerDown={() => {
        focus(feed.id);
      }}
    >
      <FeedHeader
        feed={feed}
        position={position}
        focused={focused}
        solo={solo}
        canMoveLeft={canMoveLeft}
        canMoveRight={canMoveRight}
        refreshing={stream?.status === 'loading' && items.length === 0}
        onRefresh={() => void refresh(feed.id)}
        onEdit={() => {
          openDialog({ kind: 'editFeed', boardId, feedId: feed.id });
        }}
        onToggleSolo={() => {
          setSolo(solo ? null : feed.id);
        }}
        onMove={onMove}
        onRemove={onRemove}
      />
      <div
        ref={scroller}
        onScroll={onScroll}
        onScrollEnd={() => {
          target.current = null;
        }}
        className="relative min-h-0 flex-1 snap-y snap-mandatory scrollbar-none overflow-y-auto overscroll-contain [overflow-anchor:none]"
      >
        {items.map((item, position) => {
          const distance = position - index;
          const near = Math.abs(distance) <= POSTER_RANGE;
          const mounted = distance === 0 || (preloadNext && distance === 1);
          return (
            <div key={item.key} className="relative h-full snap-start snap-always">
              {near && (
                <ItemView
                  item={item}
                  feed={feed}
                  boardId={boardId}
                  saved={stream?.saved.has(item.key) ?? false}
                  active={distance === 0}
                  mounted={mounted}
                  playing={distance === 0 && playing}
                  focused={focused}
                  userPaused={userPaused}
                  autoAdvance={autoAdvance}
                  onTogglePause={togglePause}
                  onEnded={onEnded}
                  handleRef={handle}
                />
              )}
            </div>
          );
        })}
        <div className="relative h-full snap-start snap-always">
          <FeedEnd feed={feed} boardId={boardId} stream={stream} />
        </div>
      </div>
    </section>
  );
}
