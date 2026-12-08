/**
 * Playback options of one feed (or the viewer): its speed and whether its
 * videos repeat. Each starts from a default (the feed's own speed, the
 * settings) and can be changed for the session with the controls or the
 * keyboard.
 */
import { useCallback } from 'react';

import { overridden, usePlayer } from '@/stores/player';

/** The speeds the controls offer; every provider's player supports them. */
export const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** Seconds the seek controls and shortcuts jump. */
export const SEEK_SECONDS = 5;

/** The volume step of the shortcuts. */
export const VOLUME_STEP = 0.1;

/** The next speed in `direction`, from any speed; the slowest or fastest one at the ends. */
export function stepRate(rate: number, direction: -1 | 1): number {
  const next =
    direction > 0
      ? RATES.find((candidate) => candidate > rate + 1e-9)
      : RATES.findLast((candidate) => candidate < rate - 1e-9);
  return next ?? (direction > 0 ? Math.max(...RATES) : Math.min(...RATES));
}

/** "1.25×", in the reader's number format. */
export function formatRate(rate: number, locale?: string): string {
  return `${rate.toLocaleString(locale, { maximumFractionDigits: 2 })}×`;
}

export interface PlaybackDefaults {
  rate: number;
  loop: boolean;
}

export interface PlaybackOptions {
  rate: number;
  loop: boolean;
  setRate: (rate: number) => void;
  /** Changes the speed by one step and returns the new one. */
  stepRate: (direction: -1 | 1) => number;
  /** Switches repeating and returns whether it is on now. */
  toggleLoop: () => boolean;
}

/** The speed and repeat of `id`, with their controls. */
export function usePlaybackOptions(id: string, defaults: PlaybackDefaults): PlaybackOptions {
  const { rate: baseRate, loop: baseLoop } = defaults;
  const rate = usePlayer((state) => overridden(state.rates[id], baseRate));
  const loop = usePlayer((state) => overridden(state.loops[id], baseLoop));

  const setRate = useCallback(
    (next: number) => {
      usePlayer.getState().setRate(id, next, baseRate);
    },
    [id, baseRate],
  );
  const step = useCallback(
    (direction: -1 | 1) => {
      const state = usePlayer.getState();
      const next = stepRate(overridden(state.rates[id], baseRate), direction);
      state.setRate(id, next, baseRate);
      return next;
    },
    [id, baseRate],
  );
  const toggleLoop = useCallback(() => {
    const state = usePlayer.getState();
    const next = !overridden(state.loops[id], baseLoop);
    state.setLoop(id, next, baseLoop);
    return next;
  }, [id, baseLoop]);

  return { rate, loop, setRate, stepRate: step, toggleLoop };
}
