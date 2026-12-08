import { beforeAll, describe, expect, it } from 'vitest';

import {
  bytes,
  clock,
  compactNumber,
  duration,
  relativeTime,
  screenTime,
  statNumber,
} from './format';
import { i18n } from './i18n';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('clock', () => {
  it('formats seconds as a playback clock', () => {
    expect(clock(7)).toBe('0:07');
    expect(clock(62.9)).toBe('1:02');
    expect(clock(3723)).toBe('1:02:03');
  });

  it('treats invalid input as zero', () => {
    expect(clock(Number.NaN)).toBe('0:00');
    expect(clock(-5)).toBe('0:00');
  });
});

describe('duration', () => {
  it('uses the largest units', () => {
    expect(duration(45_000)).toBe('45 sec');
    expect(duration(5 * 60_000)).toBe('5 min');
    expect(duration(65 * 60_000)).toBe('1 hr 5 min');
    expect(duration(2 * 3_600_000)).toBe('2 hr');
  });
});

describe('screenTime', () => {
  it('counts whole minutes', () => {
    expect(screenTime(59_000)).toBe('0 min');
    expect(screenTime(65 * 60_000 + 59_000)).toBe('1 hr 5 min');
  });
});

describe('statNumber', () => {
  it('writes numbers in full below 10,000, compact above', () => {
    expect(statNumber(1284)).toBe('1,284');
    expect(statNumber(12_900)).toBe('12.9K');
  });
});

describe('compactNumber', () => {
  it('abbreviates large numbers and marks missing ones', () => {
    expect(compactNumber(1234)).toBe('1.2K');
    expect(compactNumber(undefined)).toBe('–');
  });
});

describe('relativeTime', () => {
  it('picks a sensible unit', () => {
    const now = Date.UTC(2026, 0, 10);
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe('2 days ago');
    expect(relativeTime(now - 10_000, now)).toBe('now');
  });
});

describe('bytes', () => {
  it('scales to the right unit', () => {
    expect(bytes(512)).toBe('512 byte');
    expect(bytes(1.5 * 1024 ** 3)).toBe('1.5 GB');
  });
});
