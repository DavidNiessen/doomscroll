import { describe, expect, it } from 'vitest';

import { dueNudge, type NudgeInput } from './nudges';

const MINUTE = 60_000;

const quiet: NudgeInput = {
  todayMs: 10 * MINUTE,
  limitMs: 60 * MINUTE,
  limitDismissedOn: null,
  todayKey: '2026-12-08',
  sessionStartedAt: 1000,
  sessionMs: 5 * MINUTE,
  breakMs: 20 * MINUTE,
  breakDismissed: null,
};

/** Dismissed at `minutes` into the session that began at `startedAt`. */
function dismissed(minutes: number, startedAt = 1000) {
  return { sessionStartedAt: startedAt, sessionMs: minutes * MINUTE };
}

describe('dueNudge', () => {
  it('stays quiet below both thresholds', () => {
    expect(dueNudge(quiet)).toBeNull();
  });

  it('nudges once the daily limit is reached, once a day', () => {
    const reached = { ...quiet, todayMs: 60 * MINUTE };
    expect(dueNudge(reached)).toBe('limit');
    expect(dueNudge({ ...reached, limitDismissedOn: '2026-12-08' })).toBeNull();
    expect(dueNudge({ ...reached, limitDismissedOn: '2026-12-07' })).toBe('limit');
  });

  it('puts the limit before a break', () => {
    expect(dueNudge({ ...quiet, todayMs: 61 * MINUTE, sessionMs: 30 * MINUTE })).toBe('limit');
  });

  it('suggests a break after each interval of the session', () => {
    expect(dueNudge({ ...quiet, sessionMs: 20 * MINUTE })).toBe('break');
    expect(
      dueNudge({ ...quiet, sessionMs: 30 * MINUTE, breakDismissed: dismissed(20) }),
    ).toBeNull();
    expect(dueNudge({ ...quiet, sessionMs: 40 * MINUTE, breakDismissed: dismissed(20) })).toBe(
      'break',
    );
  });

  it('counts a new session from zero', () => {
    // Dismissed 40 minutes into the last session.
    const earlier = dismissed(40, 1);
    expect(dueNudge({ ...quiet, sessionMs: 5 * MINUTE, breakDismissed: earlier })).toBeNull();
    expect(dueNudge({ ...quiet, sessionMs: 21 * MINUTE, breakDismissed: earlier })).toBe('break');
    // Even past the old dismissal, the new session counts from its start.
    expect(dueNudge({ ...quiet, sessionMs: 45 * MINUTE, breakDismissed: earlier })).toBe('break');
  });

  it('does nothing when the nudges are off or today is unknown', () => {
    const off = { ...quiet, limitMs: undefined, breakMs: undefined, sessionMs: 99 * MINUTE };
    expect(dueNudge(off)).toBeNull();
    expect(dueNudge({ ...quiet, todayMs: undefined, limitMs: 1 })).toBeNull();
  });
});
