import { describe, expect, it } from 'vitest';

import { localDateKey, parseLocalDate } from './dates';

describe('parseLocalDate', () => {
  it('reads the date in local time', () => {
    const date = parseLocalDate('2026-03-09');
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([
      2026, 2, 9, 0,
    ]);
  });
});

describe('localDateKey', () => {
  it('names the local day, padded', () => {
    expect(localDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('round-trips through parseLocalDate', () => {
    expect(localDateKey(parseLocalDate('2026-12-31'))).toBe('2026-12-31');
  });
});
