import { useSuspenseQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';
import { Osd } from '@/features/player/Osd';
import { usePlaybackOptions } from '@/features/player/playback';
import type { MediaHandle } from '@/features/player/types';
import { usePrefetch } from '@/features/player/usePrefetch';
import { prefersReducedMotion, useSnapScroller } from '@/features/player/useSnapScroller';
import type { BoardId } from '@/lib/bindings/BoardId';
import type { Feed } from '@/lib/bindings/Feed';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import { feedTitle } from '@/lib/labels';
import { settingsQuery } from '@/lib/queries';
import { audioFeedId, isAttended, usePlayer } from '@/stores/player';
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
  const hasSound = usePlayer((state) => audioFeedId(state) === feed.id);
  const soundLocked = usePlayer((state) => state.audioLockId === feed.id);
  const attended = usePlayer((state) => isAttended(state, feed.id));
  const spotlight = usePlayer((state) => state.spotlight);
  const focus = usePlayer((state) => state.focus);
  const globalPaused = usePlayer((state) => state.paused);
  const suspended = usePlayer((state) => state.suspended);
  const openDialog = useUi((state) => state.openDialog);
  const solo = useUi((state) => state.soloFeedId === feed.id);
  const setSolo = useUi((state) => state.setSolo);
  const actions = useItemActions();
  const handle = useRef<MediaHandle | null>(null);
  // The index the user paused at; moving on resumes playback.
  const [pausedAt, setPausedAt] = useState<number | null>(null);

  const items = stream?.items ?? NO_ITEMS;
  const index = stream?.index ?? 0;
  const userPaused = pausedAt === index;
  const signature = feedSignature(feed);
  const autoAdvance = feed.options.autoAdvance ?? settings.playback.autoAdvance;
  const options = usePlaybackOptions(feed.id, {
    rate: feed.options.playbackRate ?? settings.playback.defaultRate,
    loop: !autoAdvance && settings.playback.loopVideos,
  });
  const { loop, stepRate, toggleLoop } = options;
  // The feed you listen to keeps playing when it is scrolled out of view.
  // The others play when autoplay is on and they are not set aside.
  const playing =
    (visible || soundLocked) &&
    !globalPaused &&
    !suspended &&
    !userPaused &&
    (attended || (settings.playback.autoplay && !spotlight));

  useEffect(() => {
    ensure(feed);
    // `signature` captures everything that makes the stream different.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensure, feed.id, signature]);

  useEffect(() => {
    if (stream && wantsMore(stream)) void loadMore(feed.id);
  }, [stream, loadMore, feed.id]);

  usePrefetch(items, index);

  const getIndex = useCallback(() => useFeeds.getState().streams[feed.id]?.index ?? 0, [feed.id]);
  const onIndexChange = useCallback(
    (next: number) => {
      setIndex(feed.id, next);
    },
    [feed.id, setIndex],
  );
  // The slot after the last item (loading, errors, the end) counts too.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scroller = useSnapScroller(scrollerRef, {
    index,
    lastIndex: items.length,
    getIndex,
    onIndexChange,
    generation: stream?.generation ?? 0,
  });
  const { step } = scroller;

  const next = useCallback(() => {
    step(1);
  }, [step]);

  const onEnded = useCallback(() => {
    if (autoAdvance && !loop) next();
  }, [autoAdvance, loop, next]);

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

  // The board hands a new callback every render; the controller reads the latest.
  const moving = useRef({ canMoveLeft, canMoveRight, onMove });
  useEffect(() => {
    moving.current = { canMoveLeft, canMoveRight, onMove };
  });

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
        restart: () => {
          handle.current?.seek(0);
        },
        stepRate,
        toggleLoop,
        toggleSave: () => {
          const current = currentItem();
          if (current) void actions.setSaved(current.item, !current.saved);
        },
        openOriginal: () => {
          const current = currentItem();
          if (current) actions.openOriginal(current.item);
        },
        copyLink: () => {
          const current = currentItem();
          if (current) void actions.copyLink(current.item);
        },
        refresh: () => {
          void refresh(feed.id);
        },
        reveal: () => {
          scrollerRef.current?.closest('section')?.scrollIntoView({
            behavior: prefersReducedMotion() ? 'instant' : 'smooth',
            inline: 'nearest',
            block: 'nearest',
          });
        },
        move: (direction) => {
          const latest = moving.current;
          if (direction < 0 ? latest.canMoveLeft : latest.canMoveRight) latest.onMove(direction);
        },
      }),
    [feed.id, next, step, togglePause, stepRate, toggleLoop, currentItem, actions, refresh],
  );

  return (
    <section
      aria-label={feedTitle(t, feed)}
      data-feed-id={feed.id}
      data-focused={focused || undefined}
      data-sound={hasSound || undefined}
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
        hasSound={hasSound}
        soundLocked={soundLocked}
        spotlight={spotlight && attended}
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
        onToggleSoundLock={() => {
          const player = usePlayer.getState();
          if (player.audioLockId === feed.id) player.lockAudio(null);
          else player.listen(feed.id);
        }}
        onToggleSpotlight={() => {
          const player = usePlayer.getState();
          const on = player.spotlight && isAttended(player, feed.id);
          player.focus(feed.id);
          player.setSpotlight(!on);
        }}
        onMove={onMove}
        onRemove={onRemove}
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Osd target={feed.id} />
        <div
          ref={scrollerRef}
          onScroll={scroller.onScroll}
          onScrollEnd={scroller.onScrollEnd}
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
                    focusId={feed.id}
                    feedId={feed.id}
                    boardId={boardId}
                    rate={options.rate}
                    loop={loop}
                    onRateChange={options.setRate}
                    onToggleLoop={options.toggleLoop}
                    saved={stream?.saved.has(item.key) ?? false}
                    active={distance === 0}
                    mounted={mounted}
                    playing={distance === 0 && playing}
                    userPaused={userPaused}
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
      </div>
    </section>
  );
}
