/**
 * When to step in: once a day when the daily limit is reached, and after
 * every stretch of continuous scrolling as long as the break interval.
 */

export type Nudge = 'limit' | 'break';

export interface NudgeInput {
  /** Screen time today, if known yet. */
  todayMs: number | undefined;
  limitMs: number | undefined;
  /** The local day the limit nudge was last dismissed, `YYYY-MM-DD`. */
  limitDismissedOn: string | null;
  /** Today, `YYYY-MM-DD`. */
  todayKey: string;
  /** Identifies the current session (when it began). */
  sessionStartedAt: number;
  /** Visible time in the current session. */
  sessionMs: number;
  breakMs: number | undefined;
  /** When the last break nudge was dismissed, in its session's time. */
  breakDismissed: BreakDismissal | null;
}

export interface BreakDismissal {
  sessionStartedAt: number;
  sessionMs: number;
}

/** The nudge to show now, if any; the daily limit comes first. */
export function dueNudge(input: NudgeInput): Nudge | null {
  const { todayMs, limitMs, breakMs, sessionMs } = input;
  if (
    limitMs !== undefined &&
    todayMs !== undefined &&
    todayMs >= limitMs &&
    input.limitDismissedOn !== input.todayKey
  ) {
    return 'limit';
  }
  // A dismissal in an earlier session does not count: a new one starts at zero.
  const dismissed = input.breakDismissed;
  const since = dismissed?.sessionStartedAt === input.sessionStartedAt ? dismissed.sessionMs : 0;
  if (breakMs !== undefined && sessionMs - since >= breakMs) return 'break';
  return null;
}

/** Whether today is past the daily limit. */
export function overLimit(todayMs: number | undefined, limitMs: number | undefined): boolean {
  return limitMs !== undefined && todayMs !== undefined && todayMs >= limitMs;
}
