import { describe, expect, it } from 'vitest';

import { isValidLength, longestChoices, outsideLength, shortestChoices } from './videoLength';

describe('outsideLength', () => {
  it('lets everything through without a length', () => {
    expect(outsideLength(1_000, {})).toBe(false);
    expect(outsideLength(3_600_000, {})).toBe(false);
  });

  it('includes both bounds', () => {
    const length = { minDurationSecs: 10, maxDurationSecs: 60 };
    expect(outsideLength(9_999, length)).toBe(true);
    expect(outsideLength(10_000, length)).toBe(false);
    expect(outsideLength(60_000, length)).toBe(false);
    expect(outsideLength(60_001, length)).toBe(true);
  });

  it('keeps videos of unknown length', () => {
    expect(outsideLength(undefined, { minDurationSecs: 10, maxDurationSecs: 60 })).toBe(false);
  });
});

describe('isValidLength', () => {
  it('needs the shortest to be no longer than the longest', () => {
    expect(isValidLength({})).toBe(true);
    expect(isValidLength({ minDurationSecs: 30 })).toBe(true);
    expect(isValidLength({ minDurationSecs: 30, maxDurationSecs: 30 })).toBe(true);
    expect(isValidLength({ minDurationSecs: 60, maxDurationSecs: 30 })).toBe(false);
    expect(isValidLength({ maxDurationSecs: 0 })).toBe(false);
  });
});

describe('length choices', () => {
  it('never offers a shortest video longer than the longest', () => {
    expect(shortestChoices(undefined, undefined)).toEqual([5, 10, 15, 30, 60]);
    expect(shortestChoices(undefined, 15)).toEqual([5, 10, 15]);
  });

  it('never offers a longest video shorter than the shortest', () => {
    expect(longestChoices(undefined, undefined)).toEqual([15, 30, 60, 90, 180, 600]);
    expect(longestChoices(undefined, 60)).toEqual([60, 90, 180, 600]);
  });

  it('keeps a length that is not one of the standard ones', () => {
    expect(shortestChoices(20, undefined)).toEqual([5, 10, 15, 20, 30, 60]);
    expect(longestChoices(45, 30)).toEqual([30, 45, 60, 90, 180, 600]);
  });
});
