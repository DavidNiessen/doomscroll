import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Plus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DRAG_REGION } from '@/components/layout/titleBar';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/EmptyState';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/Menu';
import { FeedColumn } from '@/features/feed/FeedColumn';
import { BoardIcon } from '@/features/shell/BoardIcon';
import { useShortcutHints } from '@/features/shortcuts/useKeymap';
import { useSessionBoard } from '@/features/wellbeing/session';
import { SessionTimer } from '@/features/wellbeing/SessionTimer';
import type { Board } from '@/lib/bindings/Board';
import type { Feed } from '@/lib/bindings/Feed';
import type { FeedId } from '@/lib/bindings/FeedId';
import { toIpcError } from '@/lib/ipc';
import { feedTitle } from '@/lib/labels';
import { boardsQuery } from '@/lib/queries';
import { usePlayer } from '@/stores/player';
import { toast } from '@/stores/toasts';
import { useUi } from '@/stores/ui';

import { layoutColumns } from './layout';
import { useAddFeed, useRemoveFeed, useReorderFeeds } from './mutations';

/** Tailwind's `md` breakpoint: below it the board is a one-column pager. */
const COMPACT_BELOW = 768;
const GAP = 8;

function cssPixels(name: string, fallback: number): number {
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(name),
  );
  return Number.isFinite(value) ? value : fallback;
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      // The content box: padding is not available to columns.
      const style = getComputedStyle(element);
      const horizontal =
        Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
      const vertical = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      setSize({
        width: Math.max(0, element.clientWidth - horizontal),
        height: Math.max(0, element.clientHeight - vertical),
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return size;
}

/** Which columns are at least mostly on screen. */
function useVisibleColumns(root: React.RefObject<HTMLElement | null>, ids: readonly FeedId[]) {
  const [visible, setVisible] = useState<ReadonlySet<FeedId>>(new Set());
  const key = ids.join(',');
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible((previous) => {
          const next = new Set(previous);
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.feedId;
            if (!id) continue;
            if (entry.isIntersecting) next.add(id);
            else next.delete(id);
          }
          return next;
        });
      },
      { root: element, threshold: 0.6 },
    );
    for (const column of element.querySelectorAll('[data-feed-id]')) observer.observe(column);
    return () => {
      observer.disconnect();
    };
  }, [root, key]);
  return visible;
}

function BoardSwitcher({ board }: { board: Board }) {
  const { data: boards } = useSuspenseQuery(boardsQuery);
  const { t } = useTranslation();
  const openDialog = useUi((state) => state.openDialog);
  const navigate = useNavigate();
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          className="hover:bg-surface-hover flex max-w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1"
        >
          <BoardIcon board={board} className="size-6" />
          <span className="font-display truncate text-base font-semibold">{board.name}</span>
          <ChevronDown className="text-fg-muted size-4 shrink-0 md:hidden" aria-hidden />
        </button>
      </MenuTrigger>
      <MenuContent align="start">
        {boards.map((candidate) => (
          <MenuItem
            key={candidate.id}
            icon={<BoardIcon board={candidate} className="size-5" />}
            onSelect={() => {
              void navigate({ to: '/boards/$boardId', params: { boardId: candidate.id } });
            }}
          >
            {candidate.name}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          icon={<Plus />}
          onSelect={() => {
            openDialog({ kind: 'createBoard' });
          }}
        >
          {t('nav.newBoard')}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function BoardPage({ boardId }: { boardId: string }) {
  const hint = useShortcutHints();
  const { t } = useTranslation();
  const { data: boards } = useSuspenseQuery(boardsQuery);
  const board = boards.find((candidate) => candidate.id === boardId);
  const openDialog = useUi((state) => state.openDialog);
  const setLastBoard = useUi((state) => state.setLastBoard);
  const soloFeedId = useUi((state) => state.soloFeedId);
  const setSolo = useUi((state) => state.setSolo);
  const focusedFeedId = usePlayer((state) => state.focusedFeedId);
  const focus = usePlayer((state) => state.focus);
  const audioLockId = usePlayer((state) => state.audioLockId);
  const lockAudio = usePlayer((state) => state.lockAudio);
  const paused = usePlayer((state) => state.paused);
  const togglePaused = usePlayer((state) => state.togglePaused);
  const muted = usePlayer((state) => state.muted);
  const toggleMuted = usePlayer((state) => state.toggleMuted);
  const addFeed = useAddFeed();
  const removeFeed = useRemoveFeed();
  const reorder = useReorderFeeds();
  const area = useRef<HTMLDivElement>(null);
  const size = useSize(area);

  useSessionBoard(boardId);
  useEffect(() => {
    setLastBoard(boardId);
  }, [boardId, setLastBoard]);

  const feeds = useMemo(() => board?.feeds ?? [], [board]);
  const solo = feeds.find((feed) => feed.id === soloFeedId);
  const shown = useMemo(() => (solo ? [solo] : feeds), [solo, feeds]);

  // Leaving focus mode when its feed disappears.
  useEffect(() => {
    if (soloFeedId && !solo) setSolo(null);
  }, [soloFeedId, solo, setSolo]);

  // The focus starts on the first feed of a board.
  useEffect(() => {
    if (!feeds.some((feed) => feed.id === focusedFeedId)) focus(feeds[0]?.id ?? null);
  }, [feeds, focusedFeedId, focus]);

  // A sound lock ends with its feed (removed, or on another board).
  useEffect(() => {
    if (audioLockId && !feeds.some((feed) => feed.id === audioLockId)) lockAudio(null);
  }, [feeds, audioLockId, lockAudio]);

  const compact = size.width > 0 && window.innerWidth < COMPACT_BELOW;
  const layout = layoutColumns({
    width: size.width,
    height: size.height,
    weights: shown.map((feed) => feed.options.width ?? 1),
    minWidth: cssPixels('--ds-feed-min-width', 240),
    maxWidth: cssPixels('--ds-feed-max-width', 520),
    gap: GAP,
    compact,
  });
  const ids = useMemo(() => shown.map((feed) => feed.id), [shown]);
  const visible = useVisibleColumns(area, ids);

  // On a pager, the audio follows the page you swipe to.
  useEffect(() => {
    if (!layout.paged || visible.size !== 1) return;
    const [only] = visible;
    if (only) focus(only);
  }, [layout.paged, visible, focus]);

  if (!board) return null;

  const move = (feed: Feed, direction: -1 | 1) => {
    const order = feeds.map((candidate) => candidate.id);
    const from = order.indexOf(feed.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to] ?? feed.id, feed.id];
    reorder.mutate({ boardId: board.id, ids: order });
  };

  const remove = (feed: Feed) => {
    const position = feeds.indexOf(feed);
    removeFeed.mutate(feed.id, {
      onSuccess: () => {
        toast({
          message: t('feed.removed'),
          action: {
            label: t('item.undo'),
            run: () => {
              addFeed.mutate(
                {
                  boardId: board.id,
                  feed: {
                    provider: feed.provider,
                    source: feed.source,
                    options: feed.options,
                    ...(feed.accountId ? { accountId: feed.accountId } : {}),
                    ...(feed.title ? { title: feed.title } : {}),
                  },
                },
                {
                  onSuccess: (restored) => {
                    const order = feeds
                      .map((candidate) => candidate.id)
                      .filter((id) => id !== feed.id);
                    order.splice(position, 0, restored.id);
                    reorder.mutate({ boardId: board.id, ids: order });
                  },
                },
              );
            },
          },
        });
      },
      onError: (error) => {
        toast({ message: toIpcError(error).message, tone: 'danger' });
      },
    });
  };

  const pageIndex = shown.findIndex((feed) => visible.has(feed.id));
  const firstVisible = pageIndex;
  const lastVisible = shown.findLastIndex((feed) => visible.has(feed.id));

  /** Scrolls a page of columns left or right. */
  const page = (direction: -1 | 1) => {
    const step = ((layout.widths[0] ?? 0) + layout.gap) * layout.perPage;
    area.current?.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        {...DRAG_REGION}
        className="chrome:h-14 flex h-12 shrink-0 items-center gap-1 pr-[calc(0.5rem+var(--ds-header-end))] pl-[calc(0.5rem+var(--ds-header-start))] md:pr-[calc(0.75rem+var(--ds-header-end))] md:pl-[calc(0.75rem+var(--ds-header-start))]"
      >
        <div className="min-w-0 flex-1">
          <BoardSwitcher board={board} />
        </div>
        <div className="md:hidden">
          <SessionTimer />
        </div>
        <IconButton
          label={paused ? t('item.play') : t('palette.togglePlay')}
          shortcut={hint('pauseAll')}
          size="sm"
          onClick={togglePaused}
        >
          {paused ? <Play /> : <Pause />}
        </IconButton>
        <IconButton
          label={muted ? t('item.unmute') : t('item.mute')}
          shortcut={hint('mute')}
          size="sm"
          onClick={toggleMuted}
        >
          {muted ? <VolumeX /> : <Volume2 />}
        </IconButton>
        <Button
          size="sm"
          variant="primary"
          className="ml-1"
          onClick={() => {
            openDialog({ kind: 'addFeed', boardId: board.id });
          }}
        >
          <Plus className="size-4" />
          <span className="max-sm:sr-only">{t('board.addFeed')}</span>
        </Button>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <div
          ref={area}
          className={cn(
            'relative flex min-h-0 flex-1 scrollbar-none overflow-x-auto overflow-y-hidden md:scroll-px-3 md:px-3 md:pb-3',
            layout.paged && 'snap-x snap-mandatory',
            !layout.paged && 'justify-center',
          )}
          style={{ gap: layout.gap }}
        >
          {shown.length === 0 ? (
            <div className="grid flex-1 place-items-center">
              <EmptyState
                title={t('board.empty.title')}
                body={t('board.empty.body')}
                action={
                  <Button
                    variant="primary"
                    onClick={() => {
                      openDialog({ kind: 'addFeed', boardId: board.id });
                    }}
                  >
                    {t('board.empty.action')}
                  </Button>
                }
              />
            </div>
          ) : (
            shown.map((feed, position) => (
              <div
                key={feed.id}
                data-feed-id={feed.id}
                className={cn(
                  'md:border-border flex min-h-0 shrink-0 snap-start overflow-hidden md:rounded-xl md:border',
                )}
                style={{ width: layout.widths[position] ?? 0 }}
              >
                <FeedColumn
                  feed={feed}
                  boardId={board.id}
                  visible={visible.has(feed.id)}
                  preloadNext={layout.perPage <= 3}
                  position={feeds.indexOf(feed) + 1}
                  canMoveLeft={feeds.indexOf(feed) > 0}
                  canMoveRight={feeds.indexOf(feed) < feeds.length - 1}
                  onMove={(direction) => {
                    move(feed, direction);
                  }}
                  onRemove={() => {
                    remove(feed);
                  }}
                  className="flex-1"
                />
              </div>
            ))
          )}
        </div>

        {layout.paged && !compact && firstVisible > 0 && (
          <IconButton
            label={t('board.previousFeed')}
            variant="solid"
            className="absolute top-1/2 left-1 z-30 -translate-y-1/2 shadow-lg"
            onClick={() => {
              page(-1);
            }}
          >
            <ChevronLeft />
          </IconButton>
        )}
        {layout.paged && !compact && lastVisible >= 0 && lastVisible < shown.length - 1 && (
          <IconButton
            label={t('board.nextFeed')}
            variant="solid"
            className="absolute top-1/2 right-1 z-30 -translate-y-1/2 shadow-lg"
            onClick={() => {
              page(1);
            }}
          >
            <ChevronRight />
          </IconButton>
        )}
      </div>

      {layout.paged && shown.length > 1 && (
        <div className="flex shrink-0 justify-center gap-1.5 py-1.5" aria-hidden>
          {shown.map((feed, position) => (
            <span
              key={feed.id}
              title={feedTitle(t, feed)}
              className={cn(
                'h-1.5 rounded-full transition-all',
                position === pageIndex ? 'bg-fg w-4' : 'bg-fg-subtle w-1.5',
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}
