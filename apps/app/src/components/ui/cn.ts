import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** Knows the design-token theme, so e.g. `text-fg-muted` and `text-sm` do not clash. */
const merge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-family': [{ font: ['sans', 'display', 'mono'] }],
    },
  },
});

/**
 * Joins class names, dropping falsy ones. Later Tailwind classes win over
 * earlier conflicting ones, so callers can override component defaults.
 */
export function cn(...values: ClassValue[]): string {
  return merge(clsx(values));
}
