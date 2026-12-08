import type { TFunction } from 'i18next';

import { day } from '@/lib/format';

export interface DayGroup<T> {
  /** The local calendar day, `YYYY-MM-DD`. */
  day: string;
  /** Relative to the day the list was grouped on. */
  kind: 'today' | 'yesterday' | 'earlier';
  /** A time within the day, for formatting it. */
  timestamp: number;
  entries: T[];
}

function localDay(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Splits a newest-first list into local calendar days, keeping the order
 * of both days and entries.
 */
export function groupByDay<T>(
  entries: readonly T[],
  timeOf: (entry: T) => number,
  now = Date.now(),
): DayGroup<T>[] {
  const today = localDay(now);
  const reference = new Date(now);
  const yesterday = localDay(
    new Date(reference.getFullYear(), reference.getMonth(), reference.getDate() - 1).getTime(),
  );
  const groups: DayGroup<T>[] = [];
  for (const entry of entries) {
    const timestamp = timeOf(entry);
    const key = localDay(timestamp);
    const last = groups.at(-1);
    if (last?.day === key) {
      last.entries.push(entry);
      continue;
    }
    groups.push({
      day: key,
      kind: key === today ? 'today' : key === yesterday ? 'yesterday' : 'earlier',
      timestamp,
      entries: [entry],
    });
  }
  return groups;
}

export function dayLabel(t: TFunction, group: Pick<DayGroup<unknown>, 'kind' | 'timestamp'>) {
  if (group.kind === 'today') return t('history.today');
  if (group.kind === 'yesterday') return t('history.yesterday');
  return day(group.timestamp);
}
