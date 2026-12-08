/** Locale-aware formatting of numbers, durations and dates. */
import { i18n } from './i18n';

function locale(): string {
  return i18n.language || 'en';
}

/** 1234 → "1.2K" (or "1234" style per locale). */
export function compactNumber(value: number | undefined): string {
  if (value === undefined) return '–';
  return new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

function unit(value: number, name: 'hour' | 'minute' | 'second'): string {
  return new Intl.NumberFormat(locale(), {
    style: 'unit',
    unit: name,
    unitDisplay: 'short',
  }).format(value);
}

/** A length of time, e.g. "1 hr 5 min" or "45 sec". */
export function duration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0)
    return minutes > 0 ? `${unit(hours, 'hour')} ${unit(minutes, 'minute')}` : unit(hours, 'hour');
  if (minutes > 0) return unit(minutes, 'minute');
  return unit(seconds, 'second');
}

/** Time spent, in whole minutes: "1 hr 5 min", "0 min". */
export function screenTime(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  return minutes === 0 ? unit(0, 'minute') : duration(minutes * 60_000);
}

/** A figure that stands alone: in full below 10,000, then compact ("12.9K"). */
export function statNumber(value: number): string {
  return value < 10_000 ? new Intl.NumberFormat(locale()).format(value) : compactNumber(value);
}

/** A playback clock, e.g. "0:07" or "1:02:03". */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** "3 days ago", "in 2 hours", "now". */
export function relativeTime(timestamp: number, now = Date.now()): string {
  const diff = timestamp - now;
  const abs = Math.abs(diff);
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 86_400_000],
    ['month', 30 * 86_400_000],
    ['week', 7 * 86_400_000],
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
  ];
  for (const [unit, size] of units) {
    if (abs >= size) return format.format(Math.round(diff / size), unit);
  }
  return format.format(0, 'second');
}

/** A calendar day, e.g. "Mon, 7 Dec"; with the year if it is not this year. */
export function day(timestamp: number, now = Date.now()): string {
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale(), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(timestamp);
}

/** A time of day, e.g. "14:05" or "2:05 PM". */
export function time(timestamp: number): string {
  return new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(
    timestamp,
  );
}

/** Bytes as "1.5 GB". */
export function bytes(value: number): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return new Intl.NumberFormat(locale(), {
    style: 'unit',
    unit: units[index],
    unitDisplay: 'short',
    maximumFractionDigits: size < 10 && index > 0 ? 1 : 0,
  }).format(size);
}
