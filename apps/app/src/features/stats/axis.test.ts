import { describe, expect, it } from 'vitest';

import {
  countSteps,
  DURATION_STEPS,
  durationTickFormat,
  labelledColumns,
  localDateKey,
  niceTicks,
  parseLocalDate,
} from './axis';

const MINUTE = 60_000;

describe('niceTicks', () => {
  it('covers the maximum with round duration steps', () => {
    expect(niceTicks(83 * MINUTE, DURATION_STEPS)).toEqual([0, 30, 60, 90].map((m) => m * MINUTE));
    expect(niceTicks(4 * MINUTE, DURATION_STEPS)).toEqual([0, 1, 2, 3, 4].map((m) => m * MINUTE));
  });

  it('ends exactly on the maximum when it is round', () => {
    expect(niceTicks(60 * MINUTE, DURATION_STEPS)).toEqual(
      [0, 15, 30, 45, 60].map((m) => m * MINUTE),
    );
  });

  it('gives an empty chart one interval', () => {
    expect(niceTicks(0, DURATION_STEPS)).toEqual([0, MINUTE]);
    expect(niceTicks(0, countSteps(0))).toEqual([0, 1]);
  });

  it('uses 1-2-5 steps for counts', () => {
    expect(niceTicks(57, countSteps(57))).toEqual([0, 20, 40, 60]);
    expect(niceTicks(7, countSteps(7))).toEqual([0, 2, 4, 6, 8]);
  });
});

describe('countSteps', () => {
  it('reaches the maximum', () => {
    expect(countSteps(120)).toEqual([1, 2, 5, 10, 20, 50, 100, 200, 500]);
  });
});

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

describe('labelledColumns', () => {
  it('always labels the newest column', () => {
    expect([...labelledColumns(10, 4)].sort((a, b) => a - b)).toEqual([1, 5, 9]);
    expect([...labelledColumns(3, 1)].sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });
});

describe('durationTickFormat', () => {
  it('uses hours when every tick is a whole hour', () => {
    const ticks = niceTicks(170 * MINUTE, DURATION_STEPS);
    expect(ticks.map(durationTickFormat(ticks, 'en'))).toEqual(['0h', '1h', '2h', '3h']);
  });

  it('uses minutes otherwise, even for whole hours', () => {
    const ticks = niceTicks(83 * MINUTE, DURATION_STEPS);
    expect(ticks.map(durationTickFormat(ticks, 'en'))).toEqual(['0m', '30m', '60m', '90m']);
  });
});
