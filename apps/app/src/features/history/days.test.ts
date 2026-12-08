import { describe, expect, it } from 'vitest';

import { groupByDay } from './days';

const at = (year: number, month: number, date: number, hour = 12) =>
  new Date(year, month - 1, date, hour).getTime();

describe('groupByDay', () => {
  const now = at(2026, 3, 10, 9);

  it('groups a newest-first list into local days', () => {
    const times = [at(2026, 3, 10, 8), at(2026, 3, 10, 0), at(2026, 3, 9, 23), at(2026, 3, 2)];
    const groups = groupByDay(times, (time) => time, now);
    expect(groups.map((group) => [group.day, group.kind, group.entries.length])).toEqual([
      ['2026-03-10', 'today', 2],
      ['2026-03-09', 'yesterday', 1],
      ['2026-03-02', 'earlier', 1],
    ]);
  });

  it('knows yesterday across a month boundary', () => {
    const groups = groupByDay([at(2026, 2, 28)], (time) => time, at(2026, 3, 1));
    expect(groups[0]?.kind).toBe('yesterday');
  });

  it('returns nothing for nothing', () => {
    expect(groupByDay([], (time: number) => time, now)).toEqual([]);
  });
});
