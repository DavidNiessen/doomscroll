import {
  BadgeCheck,
  Bookmark,
  Copy,
  EyeOff,
  Hash,
  MoreVertical,
  Music2,
  Play,
  RotateCw,
  SquareArrowOutUpRight,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/Menu';
import { EmbedMedia } from '@/features/player/EmbedMedia';
import { ImageMedia } from '@/features/player/ImageMedia';
import { PlaybackControls } from '@/features/player/PlaybackControls';
import { ProgressBar } from '@/features/player/ProgressBar';
import { INITIAL_PLAYBACK, type MediaHandle, type PlaybackState } from '@/features/player/types';
import { useWatchReport } from '@/features/player/useWatchReport';
import { VideoMedia } from '@/features/player/VideoMedia';
import { useShortcutHints } from '@/features/shortcuts/useKeymap';
import type { BoardId } from '@/lib/bindings/BoardId';
import type { FeedId } from '@/lib/bindings/FeedId';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import { compactNumber, relativeTime } from '@/lib/format';
import { providerName } from '@/lib/labels';
import { audioFeedId, usePlayer } from '@/stores/player';

import { useItemActions } from './actions';

/** Two clicks within this window are a double click. */
const DOUBLE_TAP_MS = 280;
/** Holding the pointer this long plays at 2×. */
const HOLD_MS = 400;
/** Moving further than this cancels a tap or hold (it is a scroll). */
const MOVE_TOLERANCE = 10;
/** The controls hide this long after the mouse stops moving over the video. */
const CONTROLS_IDLE_MS = 2500;

export interface ItemViewProps {
  item: FeedItem;
  /** Where the audio focus goes when the item is touched: its feed or the viewer. */
  focusId: string;
  /** The feed and board it plays in, for the watch history; none in the viewer. */
  feedId?: FeedId | undefined;
  boardId?: BoardId | undefined;
  /** The speed to play at (holding the pointer doubles it for a moment). */
  rate: number;
  /** Repeat the video instead of ending it. */
  loop: boolean;
  onRateChange: (rate: number) => void;
  onToggleLoop: () => void;
  saved: boolean;
  /** The column's current item. */
  active: boolean;
  /** Mount the player (current item and its neighbours). */
  mounted: boolean;
  /** Play now: active, visible and not paused. */
  playing: boolean;
  /** The user paused this column. */
  userPaused: boolean;
  onTogglePause: () => void;
  onEnded: () => void;
  handleRef: RefObject<MediaHandle | null>;
}

function Poster({ item }: { item: FeedItem }) {
  const url = item.thumbnail?.url;
  if (!url) return null;
  return (
    <img
      src={url}
      alt=""
      draggable={false}
      className="absolute inset-0 size-full object-contain"
      loading="lazy"
    />
  );
}

/** One item in a feed column: media, gestures and our own overlay controls. */
export function ItemView({
  item,
  focusId,
  feedId,
  boardId,
  rate: baseRate,
  loop,
  onRateChange,
  onToggleLoop,
  saved,
  active,
  mounted,
  playing,
  userPaused,
  onTogglePause,
  onEnded,
  handleRef,
}: ItemViewProps) {
  const hint = useShortcutHints();
  const { t } = useTranslation();
  const muted = usePlayer((state) => state.muted);
  // The sound plays here: this is the focused feed, or the sound is locked to it.
  const hasSound = usePlayer((state) => audioFeedId(state) === focusId);
  const volume = usePlayer((state) => state.volume);
  const setMuted = usePlayer((state) => state.setMuted);
  const setVolume = usePlayer((state) => state.setVolume);
  const focus = usePlayer((state) => state.focus);
  const hear = usePlayer((state) => state.hear);
  const actions = useItemActions();
  const [playback, setPlayback] = useState<PlaybackState>(INITIAL_PLAYBACK);
  const [holding, setHolding] = useState(false);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number }[]>([]);
  const [expanded, setExpanded] = useState(false);
  // The controls show while the mouse moves over the video, the keyboard is
  // in it, a menu of theirs is open or the video is paused.
  const [awake, setAwake] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const idleTimer = useRef<number | undefined>(undefined);
  const localHandle = useRef<MediaHandle | null>(null);

  // Only the active item exposes its controls to the column.
  useEffect(() => {
    if (!active) return;
    handleRef.current = {
      time: () => localHandle.current?.time() ?? 0,
      seek: (seconds) => localHandle.current?.seek(seconds),
      retry: () => localHandle.current?.retry(),
    };
    return () => {
      handleRef.current = null;
    };
  }, [active, handleRef]);

  useWatchReport({
    itemKey: item.key,
    feedId,
    boardId,
    active,
    playing: playback.playing,
    ended: playback.ended,
  });

  const onAutoplayBlocked = useCallback(() => {
    setMuted(true);
  }, [setMuted]);

  // Tap, double tap and hold, all from pointer events so touch and mouse agree.
  const gesture = useRef<{
    x: number;
    y: number;
    hold: number | undefined;
    held: boolean;
    moved: boolean;
  } | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);
  const lastTap = useRef(0);

  useEffect(
    () => () => {
      window.clearTimeout(tapTimer.current);
      window.clearTimeout(gesture.current?.hold);
      window.clearTimeout(idleTimer.current);
    },
    [],
  );

  const wake = () => {
    setAwake(true);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => {
      setAwake(false);
    }, CONTROLS_IDLE_MS);
  };
  const controlsShown =
    active && !playback.failure && (awake || focusWithin || menuOpen || userPaused);

  const rate = holding ? 2 : baseRate;
  const mediaProps = {
    item,
    shouldPlay: playing,
    muted: muted || !hasSound,
    volume,
    rate,
    loop,
    onState: setPlayback,
    onEnded,
    onAutoplayBlocked,
    handleRef: localHandle,
  };

  const provider = providerName(t, item.provider);
  const stats: string[] = [];
  if (item.stats.views !== undefined) {
    stats.push(
      t('item.views', { count: item.stats.views, value: compactNumber(item.stats.views) }),
    );
  }
  if (item.stats.likes !== undefined) {
    stats.push(
      t('item.likes', { count: item.stats.likes, value: compactNumber(item.stats.likes) }),
    );
  }

  return (
    // A size container: narrow columns (many feeds side by side) get a
    // compact overlay.
    <div
      className="@container relative size-full overflow-hidden bg-black text-white select-none"
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') wake();
      }}
      onPointerLeave={() => {
        window.clearTimeout(idleTimer.current);
        setAwake(false);
      }}
      onFocus={() => {
        setFocusWithin(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusWithin(false);
      }}
    >
      {item.thumbnail && (
        <img
          src={item.thumbnail.url}
          alt=""
          aria-hidden
          draggable={false}
          className="absolute inset-0 size-full scale-110 object-cover opacity-40 blur-2xl"
          loading="lazy"
        />
      )}
      {mounted ? (
        item.media.kind === 'video' ? (
          <VideoMedia {...mediaProps} />
        ) : item.media.kind === 'images' ? (
          <ImageMedia {...mediaProps} />
        ) : (
          <>
            <Poster item={item} />
            <EmbedMedia {...mediaProps} />
          </>
        )
      ) : (
        <Poster item={item} />
      )}

      {/* Gesture surface: everything without its own control. */}
      <div
        className="absolute inset-0 z-10"
        aria-hidden
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const start = { x: event.clientX, y: event.clientY, held: false, moved: false };
          gesture.current = {
            ...start,
            hold: window.setTimeout(() => {
              if (!gesture.current || gesture.current.moved) return;
              gesture.current.held = true;
              setHolding(true);
            }, HOLD_MS),
          };
        }}
        onPointerMove={(event) => {
          const current = gesture.current;
          if (!current) return;
          if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > MOVE_TOLERANCE) {
            current.moved = true;
            window.clearTimeout(current.hold);
          }
        }}
        onPointerCancel={() => {
          if (gesture.current) window.clearTimeout(gesture.current.hold);
          gesture.current = null;
          setHolding(false);
        }}
        onPointerUp={(event) => {
          const current = gesture.current;
          gesture.current = null;
          if (!current) return;
          window.clearTimeout(current.hold);
          if (current.held) {
            setHolding(false);
            return;
          }
          if (current.moved) return;
          focus(focusId);
          const now = performance.now();
          if (now - lastTap.current < DOUBLE_TAP_MS) {
            window.clearTimeout(tapTimer.current);
            lastTap.current = 0;
            const rect = event.currentTarget.getBoundingClientRect();
            setHearts((list) => [
              ...list,
              { id: now, x: event.clientX - rect.left, y: event.clientY - rect.top },
            ]);
            if (!saved) void actions.setSaved(item, true);
            return;
          }
          lastTap.current = now;
          tapTimer.current = window.setTimeout(onTogglePause, DOUBLE_TAP_MS);
        }}
      />

      {hearts.map((heart) => (
        <Bookmark
          key={heart.id}
          aria-hidden
          className="animate-pop fill-accent text-accent pointer-events-none absolute z-30 size-20 -translate-x-1/2 -translate-y-1/2 drop-shadow-lg"
          style={{ left: heart.x, top: heart.y }}
          onAnimationEnd={() => {
            setHearts((list) => list.filter((entry) => entry.id !== heart.id));
          }}
        />
      ))}

      {active && userPaused && !playback.failure && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
          <span className="grid size-16 place-items-center rounded-full bg-black/40 backdrop-blur">
            <Play className="size-8 fill-white" aria-hidden />
          </span>
        </div>
      )}
      {active && playback.buffering && !userPaused && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
          <span className="size-10 animate-spin rounded-full border-2 border-white/80 border-r-transparent" />
        </div>
      )}
      {holding && (
        <span className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-sm font-semibold">
          2× ▸▸
        </span>
      )}
      {item.sponsored && (
        <span className="absolute top-3 left-3 z-20 rounded bg-black/60 px-2 py-0.5 text-xs font-medium">
          {t('item.sponsored')}
        </span>
      )}

      {active && playback.failure && (
        <div className="absolute inset-0 z-20 grid place-items-center bg-black/70 p-6 text-center">
          <div>
            <p className="text-sm" role="alert">
              {playback.failure === 'noPlayer'
                ? t('item.noPlayer', { provider })
                : t('item.unavailable')}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-3 py-1.5 text-sm hover:bg-white/25"
                onClick={() => localHandle.current?.retry()}
              >
                <RotateCw className="size-4" />
                {t('common.retry')}
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-3 py-1.5 text-sm hover:bg-white/25"
                onClick={() => {
                  actions.openOriginal(item);
                }}
              >
                <SquareArrowOutUpRight className="size-4" />
                {t('item.openOriginal', { provider })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom gradient with author and caption. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-3 pt-16 pr-16 pb-4 @max-[17rem]:px-2.5 @max-[17rem]:pr-12 @max-[17rem]:pb-3">
        {/* The text moves up to make room for the controls; the shade stays. */}
        <div className={cn('transition-transform duration-200', controlsShown && '-translate-y-9')}>
          <div className="pointer-events-auto flex items-center gap-2">
            {item.author.avatar && (
              <img
                src={item.author.avatar.url}
                alt=""
                className="size-8 shrink-0 rounded-full object-cover ring-1 ring-white/30"
                loading="lazy"
              />
            )}
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1 text-sm font-semibold">
                <span className="truncate">{item.author.displayName || item.author.handle}</span>
                {item.author.verified && (
                  <BadgeCheck className="size-3.5 shrink-0" aria-label={t('item.verified')} />
                )}
              </div>
              <div className="truncate text-xs text-white/70">
                @{item.author.handle}
                {item.createdAt !== undefined && ` · ${relativeTime(item.createdAt)}`}
              </div>
            </div>
          </div>
          {item.caption && (
            <p
              className={cn(
                'pointer-events-auto mt-2 text-sm leading-snug break-words whitespace-pre-line',
                !(expanded && active) && 'line-clamp-2',
              )}
            >
              {item.caption}
            </p>
          )}
          {item.caption.length > 90 && (
            <button
              type="button"
              className="pointer-events-auto text-xs font-semibold text-white/80"
              onClick={() => {
                setExpanded(!(expanded && active));
              }}
            >
              {expanded && active ? t('item.showLess') : t('item.showMore')}
            </button>
          )}
          <div className="mt-1.5 flex items-center gap-3 text-xs text-white/70">
            {item.music && (
              <span className="flex min-w-0 items-center gap-1 @max-[22rem]:hidden">
                <Music2 className="size-3 shrink-0" aria-label={t('item.music')} />
                <span className="truncate">
                  {item.music.title}
                  {item.music.artist && ` · ${item.music.artist}`}
                </span>
              </span>
            )}
            {stats.length > 0 && <span className="shrink-0">{stats.join(' · ')}</span>}
          </div>
        </div>
      </div>

      {/* Action rail. */}
      <div className="absolute right-2 bottom-16 z-20 flex flex-col items-center gap-2 @max-[17rem]:right-1.5 @max-[17rem]:bottom-14 @max-[17rem]:gap-1.5 @max-[17rem]:[&_button]:size-9">
        <IconButton
          label={saved ? t('item.unsave') : t('item.save')}
          variant="overlay"
          aria-pressed={saved}
          onClick={() => {
            void actions.setSaved(item, !saved);
          }}
        >
          <Bookmark className={cn(saved && 'fill-accent text-accent')} />
        </IconButton>
        <IconButton
          label={muted || !hasSound ? t('item.unmute') : t('item.mute')}
          shortcut={hint('mute')}
          variant="overlay"
          onClick={() => {
            if (hasSound) setMuted(!muted);
            else hear(focusId);
          }}
        >
          {muted || !hasSound ? <VolumeX /> : <Volume2 />}
        </IconButton>
        <Menu>
          <MenuTrigger asChild>
            <IconButton label={t('common.more')} variant="overlay" tooltip={false}>
              <MoreVertical />
            </IconButton>
          </MenuTrigger>
          <MenuContent>
            <MenuItem
              icon={<SquareArrowOutUpRight />}
              onSelect={() => {
                actions.openOriginal(item);
              }}
            >
              {t('item.openOriginal', { provider })}
            </MenuItem>
            <MenuItem
              icon={<Copy />}
              onSelect={() => {
                void actions.copyLink(item);
              }}
            >
              {t('item.copyLink')}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<EyeOff />}
              onSelect={() => {
                void actions.hide(item, 'creator', item.author.handle);
              }}
            >
              {t('item.hideCreator', { handle: item.author.handle })}
            </MenuItem>
            {item.hashtags.slice(0, 3).map((tag) => (
              <MenuItem
                key={tag}
                icon={<Hash />}
                onSelect={() => {
                  void actions.hide(item, 'hashtag', tag);
                }}
              >
                {t('item.hideTag', { tag })}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      </div>

      {active && (
        <PlaybackControls
          playback={playback}
          paused={userPaused}
          rate={baseRate}
          loop={loop}
          audible={hasSound && !muted}
          volume={volume}
          shown={controlsShown}
          onTogglePause={onTogglePause}
          onSeek={(seconds) => localHandle.current?.seek(seconds)}
          onRateChange={onRateChange}
          onToggleLoop={onToggleLoop}
          onVolumeChange={(next) => {
            if (!hasSound) hear(focusId);
            setVolume(next);
          }}
          onMenuOpenChange={setMenuOpen}
        />
      )}
      {active && (
        <ProgressBar
          current={playback.current}
          duration={playback.duration}
          onSeek={(seconds) => localHandle.current?.seek(seconds)}
        />
      )}
    </div>
  );
}
