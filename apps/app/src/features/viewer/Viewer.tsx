import { useSuspenseQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { Dialog as Primitive } from 'radix-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DRAG_REGION, keepOpenForWindowChrome } from '@/components/layout/titleBar';
import { IconButton } from '@/components/ui/IconButton';
import { Spinner } from '@/components/ui/Spinner';
import { useItemActions } from '@/features/feed/actions';
import { columns } from '@/features/feed/columns';
import { ItemView } from '@/features/feed/ItemView';
import { Osd } from '@/features/player/Osd';
import { usePlaybackOptions } from '@/features/player/playback';
import type { MediaHandle } from '@/features/player/types';
import { usePrefetch } from '@/features/player/usePrefetch';
import { useSnapScroller } from '@/features/player/useSnapScroller';
import { useShortcutHints } from '@/features/shortcuts/useKeymap';
import { useDarkChromeSurface } from '@/features/window/chrome';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import type { ItemKey } from '@/lib/bindings/ItemKey';
import { settingsQuery } from '@/lib/queries';
import { usePlayer } from '@/stores/player';

import { VIEWER_ID } from './id';

export { VIEWER_ID };
import { useSaved } from '@/stores/saved';

import { mergeStable } from './stableList';

/** The audio focus and shortcut target while the viewer is open. */

/** Items this far from the current one render their poster. */
const POSTER_RANGE = 2;
/** Ask for more entries when this close to the end. */
const LOAD_AHEAD = 3;

export interface ViewerEntry {
  item: FeedItem;
  saved: boolean;
}

export interface ViewerProps {
  /** Where the entries come from, e.g. "Library". */
  title: string;
  /** The list as currently loaded; it may grow while the viewer is open. */
  entries: readonly ViewerEntry[];
  /** The item to start with; `null` closes the viewer. */
  startKey: ItemKey | null;
  onClose: () => void;
  hasMore: boolean;
  onLoadMore: () => void;
}

const keyOf = (entry: ViewerEntry) => entry.item.key;

/**
 * Plays saved or watched items full screen, one at a time, with the same
 * player, gestures and shortcuts as a feed column.
 */
export function Viewer({ startKey, ...props }: ViewerProps) {
  return (
    <Primitive.Root
      open={startKey !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Primitive.Portal>
        <Primitive.Overlay className="animate-fade-in fixed inset-0 z-50 bg-neutral-950" />
        <Primitive.Content
          aria-describedby={undefined}
          className="animate-fade-in fixed inset-0 z-50 flex flex-col text-white outline-none"
          onPointerDownOutside={keepOpenForWindowChrome}
          onFocusOutside={keepOpenForWindowChrome}
          // Focus the viewer itself, not its first button: space, arrows and
          // letters belong to the player (see the shortcuts).
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
          }}
        >
          {/* A new start is a new session: reset the list and position. */}
          {startKey !== null && (
            <ViewerBody
              key={startKey}
              startKey={startKey}
              title={props.title}
              entries={props.entries}
              hasMore={props.hasMore}
              onLoadMore={props.onLoadMore}
            />
          )}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

function ViewerBody({
  title,
  entries,
  startKey,
  hasMore,
  onLoadMore,
}: Omit<ViewerProps, 'startKey' | 'onClose'> & { startKey: ItemKey }) {
  const hint = useShortcutHints();
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const actions = useItemActions();
  useDarkChromeSurface();
  const suspended = usePlayer((state) => state.suspended);
  const handle = useRef<MediaHandle | null>(null);

  // The entries on screen: refetches update them but never move them.
  const [list, setList] = useState(() => mergeStable([], entries, keyOf));
  const [seen, setSeen] = useState(entries);
  if (seen !== entries) {
    setSeen(entries);
    setList((current) => mergeStable(current, entries, keyOf));
  }
  const overrides = useSaved((state) => state.overrides);
  const isSaved = (entry: ViewerEntry) => overrides[entry.item.key] ?? entry.saved;

  const startIndex = Math.max(
    0,
    list.findIndex((entry) => entry.item.key === startKey),
  );
  const [index, setIndexState] = useState(startIndex);
  const indexRef = useRef(startIndex);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const userPaused = pausedAt === index;
  const playing = !suspended && !userPaused;
  const lastIndex = hasMore ? list.length : Math.max(0, list.length - 1);

  const getIndex = useCallback(() => indexRef.current, []);
  const onIndexChange = useCallback((next: number) => {
    indexRef.current = next;
    setIndexState(next);
  }, []);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scroller = useSnapScroller(scrollerRef, { index, lastIndex, getIndex, onIndexChange });
  const { step } = scroller;

  const items = list.map((entry) => entry.item);
  usePrefetch(items, index);

  useEffect(() => {
    if (hasMore && index >= list.length - LOAD_AHEAD) onLoadMore();
  }, [hasMore, index, list.length, onLoadMore]);

  // Take the focus, the sound and the shortcuts; give them back on close.
  useEffect(() => {
    const snapshot = usePlayer.getState().takeFocus(VIEWER_ID);
    return () => {
      usePlayer.getState().restoreFocus(VIEWER_ID, snapshot);
    };
  }, []);

  const autoAdvance = settings.playback.autoAdvance;
  const options = usePlaybackOptions(VIEWER_ID, {
    rate: settings.playback.defaultRate,
    loop: !autoAdvance && settings.playback.loopVideos,
  });
  const { loop } = options;

  const next = useCallback(() => {
    step(1);
  }, [step]);

  const togglePause = useCallback(() => {
    const at = indexRef.current;
    setPausedAt((paused) => (paused === at ? null : at));
  }, []);

  const current = useCallback(() => list[indexRef.current], [list]);

  useEffect(
    () =>
      columns.register(VIEWER_ID, {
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
        stepRate: options.stepRate,
        toggleLoop: options.toggleLoop,
        toggleSave: () => {
          const entry = current();
          if (!entry) return;
          const saved = useSaved.getState().overrides[entry.item.key] ?? entry.saved;
          void actions.setSaved(entry.item, !saved);
        },
        openOriginal: () => {
          const entry = current();
          if (entry) actions.openOriginal(entry.item);
        },
        copyLink: () => {
          const entry = current();
          if (entry) void actions.copyLink(entry.item);
        },
        refresh: () => undefined,
        reveal: () => undefined,
      }),
    [next, step, togglePause, current, actions, options.stepRate, options.toggleLoop],
  );

  const onEnded = useCallback(() => {
    if (autoAdvance && !loop) next();
  }, [autoAdvance, loop, next]);

  const atEnd = index >= list.length - 1 && !hasMore;

  return (
    <>
      <header
        {...DRAG_REGION}
        className="chrome:h-14 chrome:py-0 flex shrink-0 items-center gap-3 pt-[max(0.5rem,env(safe-area-inset-top))] pr-[calc(0.75rem+var(--ds-chrome-end))] pb-2 pl-[calc(0.75rem+var(--ds-chrome-start))]"
      >
        <Primitive.Title className="font-display truncate text-base font-semibold">
          {title}
        </Primitive.Title>
        <span className="text-sm text-white/60 tabular-nums" aria-live="polite">
          {t('viewer.position', {
            current: Math.min(index + 1, list.length),
            total: list.length,
          })}
          {hasMore && '+'}
        </span>
        <Primitive.Close asChild>
          <IconButton label={t('common.close')} shortcut="Esc" className="ms-auto text-white">
            <X />
          </IconButton>
        </Primitive.Close>
      </header>
      <div className="relative flex min-h-0 flex-1 items-center justify-center gap-3 pb-[env(safe-area-inset-bottom)] md:px-3 md:pb-4">
        <Osd target={VIEWER_ID} />
        <div
          ref={scrollerRef}
          onScroll={scroller.onScroll}
          onScrollEnd={scroller.onScrollEnd}
          className="relative size-full snap-y snap-mandatory scrollbar-none overflow-y-auto overscroll-contain bg-black [overflow-anchor:none] md:aspect-[9/16] md:w-auto md:max-w-full md:rounded-xl"
        >
          {list.map((entry, position) => {
            const distance = position - index;
            return (
              <div key={entry.item.key} className="relative h-full snap-start snap-always">
                {Math.abs(distance) <= POSTER_RANGE && (
                  <ItemView
                    item={entry.item}
                    focusId={VIEWER_ID}
                    saved={isSaved(entry)}
                    active={distance === 0}
                    mounted={distance === 0 || distance === 1}
                    playing={distance === 0 && playing}
                    userPaused={userPaused}
                    rate={options.rate}
                    loop={loop}
                    onRateChange={options.setRate}
                    onToggleLoop={options.toggleLoop}
                    onTogglePause={togglePause}
                    onEnded={onEnded}
                    handleRef={handle}
                  />
                )}
              </div>
            );
          })}
          {hasMore && (
            <div className="relative grid h-full snap-start snap-always place-items-center">
              <Spinner label={t('app.loading')} />
            </div>
          )}
        </div>
        <div className="hidden flex-col gap-2 md:flex">
          <IconButton
            label={t('viewer.previous')}
            shortcut={hint('previous')}
            variant="overlay"
            disabled={index === 0}
            onClick={() => {
              step(-1);
            }}
          >
            <ChevronUp />
          </IconButton>
          <IconButton
            label={t('viewer.next')}
            shortcut={hint('next')}
            variant="overlay"
            disabled={atEnd}
            onClick={next}
          >
            <ChevronDown />
          </IconButton>
        </div>
      </div>
    </>
  );
}
