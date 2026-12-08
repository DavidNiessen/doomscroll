/**
 * Applies the chosen theme to `<html data-theme>`. "system" follows the
 * OS and updates live. The resolved theme is remembered so the next start
 * paints the right colours before settings arrive from the backend.
 */
import { useEffect } from 'react';

import type { Theme } from '@/lib/bindings/Theme';

type Resolved = Exclude<Theme, 'system'>;

const STORAGE_KEY = 'doomscroll.theme';
const LIGHT_QUERY = '(prefers-color-scheme: light)';

function systemTheme(): Resolved {
  return window.matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark';
}

export function resolveTheme(theme: Theme): Resolved {
  return theme === 'system' ? systemTheme() : theme;
}

function apply(theme: Resolved): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme === 'light' ? 'light' : 'dark';
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable (private mode); the theme still applies.
  }
}

/** Paints the last known theme; call before the first render. */
export function applyStoredTheme(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    stored = null;
  }
  const valid: readonly string[] = ['dark', 'light', 'oled'];
  apply(stored && valid.includes(stored) ? (stored as Resolved) : systemTheme());
}

export function useTheme(theme: Theme): void {
  useEffect(() => {
    apply(resolveTheme(theme));
    if (theme !== 'system') return;
    const query = window.matchMedia(LIGHT_QUERY);
    const onChange = () => {
      apply(systemTheme());
    };
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, [theme]);
}
