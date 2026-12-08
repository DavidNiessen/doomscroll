import { createContext, use } from 'react';

export const PageScrollRoot = createContext<HTMLElement | null>(null);

/** The element a page scrolls in, e.g. as the root of intersection observers. */
export function usePageScrollRoot(): HTMLElement | null {
  return use(PageScrollRoot);
}
