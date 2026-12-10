import { Pause, Play, Repeat, RotateCcw, RotateCw, Volume1, Volume2, VolumeX } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/IconButton';
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@/components/ui/Menu';
import { Slider } from '@/components/ui/Slider';
import { Tooltip } from '@/components/ui/Tooltip';
import { useShortcutHints } from '@/features/shortcuts/useKeymap';
import { clock } from '@/lib/format';

import { formatRate, RATES, SEEK_SECONDS } from './playback';
import type { PlaybackState } from './types';

/** A circular arrow with the seconds it jumps inside. */
function Jump({ icon, seconds }: { icon: ReactNode; seconds: number }) {
  return (
    <span className="relative grid place-items-center [&_svg]:size-[1.3em]!" aria-hidden>
      {icon}
      <span className="absolute text-[0.5rem] leading-none font-bold">{seconds}</span>
    </span>
  );
}

export interface PlaybackControlsProps {
  playback: PlaybackState;
  /** The user paused the video. */
  paused: boolean;
  rate: number;
  loop: boolean;
  /** Whether this video plays the sound, and how loud. */
  audible: boolean;
  volume: number;
  /** Shown; hidden controls cannot be reached by keyboard or pointer either. */
  shown: boolean;
  onTogglePause: () => void;
  onSeek: (seconds: number) => void;
  onRateChange: (rate: number) => void;
  onToggleLoop: () => void;
  onVolumeChange: (volume: number) => void;
  /** A menu opened or closed; the controls stay while it is open. */
  onMenuOpenChange: (open: boolean) => void;
}

/**
 * The player's controls over the bottom of a video: play, skip, time,
 * speed, repeat and volume. Narrow columns keep only the essentials.
 */
export function PlaybackControls({
  playback,
  paused,
  rate,
  loop,
  audible,
  volume,
  shown,
  onTogglePause,
  onSeek,
  onRateChange,
  onToggleLoop,
  onVolumeChange,
  onMenuOpenChange,
}: PlaybackControlsProps) {
  const hint = useShortcutHints();
  const { t, i18n } = useTranslation();
  const { current, duration } = playback;
  const known = duration > 0;
  const VolumeIcon = !audible || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  return (
    <div
      role="group"
      aria-label={t('item.controls')}
      // Hidden, the controls are out of the tab order and the pointer's way.
      inert={!shown}
      data-shown={shown || undefined}
      className={cn(
        'absolute inset-x-0 bottom-3.5 z-20 flex items-center gap-0.5 px-1.5 text-white transition-opacity duration-200',
        '[&_button]:text-white [&_button:hover]:bg-white/15',
        shown ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <IconButton
        label={paused ? t('item.play') : t('item.pause')}
        shortcut={hint('playPause')}
        size="sm"
        onClick={onTogglePause}
      >
        {paused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
      </IconButton>
      <IconButton
        label={t('item.back', { count: SEEK_SECONDS })}
        shortcut={hint('seekBack')}
        size="sm"
        className="@max-[20rem]:hidden"
        disabled={!known}
        onClick={() => {
          onSeek(Math.max(0, current - SEEK_SECONDS));
        }}
      >
        <Jump icon={<RotateCcw />} seconds={SEEK_SECONDS} />
      </IconButton>
      <IconButton
        label={t('item.forward', { count: SEEK_SECONDS })}
        shortcut={hint('seekForward')}
        size="sm"
        className="@max-[20rem]:hidden"
        disabled={!known}
        onClick={() => {
          onSeek(Math.min(duration, current + SEEK_SECONDS));
        }}
      >
        <Jump icon={<RotateCw />} seconds={SEEK_SECONDS} />
      </IconButton>
      {known && (
        <span className="ms-1 shrink-0 font-mono text-xs text-white/85 tabular-nums @max-[16rem]:hidden">
          {clock(current)}
          <span className="text-white/50"> / {clock(duration)}</span>
        </span>
      )}

      <span className="flex-1" />

      <Menu onOpenChange={onMenuOpenChange}>
        <Tooltip
          content={t('item.speedLabel')}
          shortcut={[hint('slower'), hint('faster')].filter(Boolean).join(' ')}
        >
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={t('item.speed', { rate: formatRate(rate, i18n.language) })}
              className={cn(
                'h-8 min-w-10 shrink-0 rounded-full px-2 font-mono text-xs font-semibold tabular-nums transition-colors',
                rate !== 1 && 'text-accent!',
              )}
            >
              {formatRate(rate, i18n.language)}
            </button>
          </MenuTrigger>
        </Tooltip>
        <MenuContent>
          <MenuLabel>{t('item.speedLabel')}</MenuLabel>
          <MenuRadioGroup
            value={String(rate)}
            onValueChange={(value) => {
              onRateChange(Number(value));
            }}
          >
            {[...RATES].reverse().map((option) => (
              <MenuRadioItem key={option} value={String(option)}>
                {option === 1 ? t('item.normalSpeed') : formatRate(option, i18n.language)}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      <IconButton
        label={t('item.repeat')}
        shortcut={hint('repeat')}
        size="sm"
        aria-pressed={loop}
        className={cn(loop && 'text-accent!')}
        onClick={onToggleLoop}
      >
        <Repeat />
      </IconButton>
      <div className="flex shrink-0 items-center gap-1.5 pe-1 @max-[22rem]:hidden">
        <VolumeIcon className="size-4 shrink-0 text-white/85" aria-hidden />
        <div className="w-16">
          <Slider
            label={t('item.volume')}
            value={audible ? volume : 0}
            min={0}
            max={1}
            step={0.05}
            onValueChange={onVolumeChange}
          />
        </div>
      </div>
    </div>
  );
}
