/** Axis scales and labels for the statistics charts. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Round steps for an axis of durations in milliseconds. */
export const DURATION_STEPS: readonly number[] = [
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  15 * MINUTE,
  20 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  4 * HOUR,
  6 * HOUR,
  12 * HOUR,
  24 * HOUR,
];

/** Round steps for an axis of counts: 1, 2, 5, 10, 20, 50, … */
export function countSteps(max: number): number[] {
  const steps: number[] = [];
  for (let magnitude = 1; steps.length === 0 || (steps.at(-1) ?? 0) < max; magnitude *= 10) {
    steps.push(magnitude, 2 * magnitude, 5 * magnitude);
  }
  return steps;
}

/**
 * Evenly spaced, round axis values from 0 to the first one at or above
 * `max`, at most `intervals` steps apart: the smallest step that covers
 * `max` that way. An empty chart still gets one interval.
 */
export function niceTicks(max: number, steps: readonly number[], intervals = 4): number[] {
  const step =
    steps.find((candidate) => Math.ceil(max / candidate) <= intervals) ?? steps.at(-1) ?? 1;
  const count = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}

/** A local day as `YYYY-MM-DD`, the way the backend names days. */
export function localDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** A `YYYY-MM-DD` date as local midnight. */
export function parseLocalDate(date: string): Date {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/**
 * Which of `count` columns get an axis label: every `every`-th, counted
 * back from the last, so the newest column is always labelled.
 */
export function labelledColumns(count: number, every: number): Set<number> {
  const labelled = new Set<number>();
  for (let index = count - 1; index >= 0; index -= Math.max(1, every)) labelled.add(index);
  return labelled;
}

/**
 * Formats the ticks of a duration axis in one unit: hours when every tick
 * is a whole hour, else minutes.
 */
export function durationTickFormat(
  ticks: readonly number[],
  locale: string,
): (value: number) => string {
  const hours = ticks.every((tick) => tick % HOUR === 0) && (ticks.at(-1) ?? 0) >= HOUR;
  const format = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: hours ? 'hour' : 'minute',
    unitDisplay: 'narrow',
  });
  return (value) => format.format(Math.round(value / (hours ? HOUR : MINUTE)));
}
