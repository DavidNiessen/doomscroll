/**
 * Which nudges the user waved off. The daily limit is dismissed for the
 * rest of the day, also across restarts; a break for the current stretch
 * of the session.
 */
import { create } from 'zustand';

import type { BreakDismissal } from './nudges';

const LIMIT_KEY = 'doomscroll.limitDismissedOn';

function readLimitDismissal(): string | null {
  try {
    return localStorage.getItem(LIMIT_KEY);
  } catch {
    return null;
  }
}

interface DismissalState {
  limitDismissedOn: string | null;
  breakDismissed: BreakDismissal | null;
  dismissLimit: (day: string) => void;
  dismissBreak: (dismissal: BreakDismissal) => void;
}

export const useDismissals = create<DismissalState>()((set) => ({
  limitDismissedOn: readLimitDismissal(),
  breakDismissed: null,
  dismissLimit: (day) => {
    try {
      localStorage.setItem(LIMIT_KEY, day);
    } catch {
      // Without storage it is remembered until the app closes.
    }
    set({ limitDismissedOn: day });
  },
  dismissBreak: (breakDismissed) => {
    set({ breakDismissed });
  },
}));
