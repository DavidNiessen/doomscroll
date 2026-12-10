/**
 * The video length a feed allows: its shortest and longest video, as the
 * feed's options store them.
 */
import type { FeedOptions } from '@/lib/bindings/FeedOptions';

export type VideoLength = Pick<FeedOptions, 'minDurationSecs' | 'maxDurationSecs'>;

/** Lengths offered as a feed's shortest video, in seconds. */
export const SHORTEST_CHOICES: readonly number[] = [5, 10, 15, 30, 60];
/** Lengths offered as a feed's longest video, in seconds. */
export const LONGEST_CHOICES: readonly number[] = [15, 30, 60, 90, 180, 600];

/**
 * Whether a video of `durationMs` falls outside `length`. A video of unknown
 * length never does, as in the backend's filters.
 */
export function outsideLength(durationMs: number | undefined, length: VideoLength): boolean {
  if (durationMs === undefined) return false;
  const { minDurationSecs: min, maxDurationSecs: max } = length;
  return (
    (min !== undefined && durationMs < min * 1000) || (max !== undefined && durationMs > max * 1000)
  );
}

/**
 * Whether `length` can let any video through: the longest is above zero and
 * not shorter than the shortest. The backend refuses feeds that fail this.
 */
export function isValidLength({
  minDurationSecs: min,
  maxDurationSecs: max,
}: VideoLength): boolean {
  if (max === 0) return false;
  return min === undefined || max === undefined || min <= max;
}

/**
 * The lengths to offer for the shortest video: the standard ones no longer
 * than `longest`, and `current` even when it is not one of them (set by an
 * older version, say), sorted.
 */
export function shortestChoices(
  current: number | undefined,
  longest: number | undefined,
): number[] {
  return choices(SHORTEST_CHOICES, current, (value) => longest === undefined || value <= longest);
}

/** The lengths to offer for the longest video; see {@link shortestChoices}. */
export function longestChoices(
  current: number | undefined,
  shortest: number | undefined,
): number[] {
  return choices(LONGEST_CHOICES, current, (value) => shortest === undefined || value >= shortest);
}

function choices(
  standard: readonly number[],
  current: number | undefined,
  allowed: (value: number) => boolean,
): number[] {
  const offered = standard.filter(allowed);
  if (current !== undefined && !offered.includes(current)) offered.push(current);
  return offered.sort((a, b) => a - b);
}
