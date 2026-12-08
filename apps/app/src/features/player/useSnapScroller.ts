import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface SnapScrollerOptions {
  /** The slot the list should show. */
  index: number;
  /** The highest slot the user can reach (e.g. an end slot after the items). */
  lastIndex: number;
  /** Reads the current index fresh, for handlers that outlive a render. */
  getIndex: () => number;
  /** Called when the user scrolled to another slot. */
  onIndexChange: (index: number) => void;
  /** Changes when the list was replaced (a refresh): realign even if nothing else changed. */
  generation?: number;
}

export interface SnapScroller {
  onScroll: () => void;
  onScrollEnd: () => void;
  /** Scrolls `delta` slots from the current (or already targeted) one. */
  step: (delta: number) => void;
}

/**
 * A vertical list of full-height, snapping slots, as in a feed column:
 * tracks which slot is on screen, keeps it aligned through resizes and
 * list changes, and lets shortcuts step through it.
 */
export function useSnapScroller(
  ref: RefObject<HTMLDivElement | null>,
  { index, lastIndex, getIndex, onIndexChange, generation = 0 }: SnapScrollerOptions,
): SnapScroller {
  const scrollTo = useCallback(
    (target: number, smooth: boolean) => {
      const element = ref.current;
      if (!element || element.clientHeight === 0) return;
      element.scrollTo({
        top: target * element.clientHeight,
        behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'instant',
      });
    },
    [ref],
  );

  // Keep the scroll position on the current slot when it was not the user
  // who moved: slots removed or added before it (browsers re-snap to the
  // previously snapped slot), a refresh, or a shortcut.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || element.clientHeight === 0) return;
    if (Math.round(element.scrollTop / element.clientHeight) !== index) {
      scrollTo(index, false);
    }
  }, [ref, index, lastIndex, generation, scrollTo]);

  // Keep the current slot aligned when the list is resized.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      element.scrollTo({ top: getIndex() * element.clientHeight, behavior: 'instant' });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref, getIndex]);

  // Where a smooth scroll started by a shortcut is heading, so repeated
  // presses keep counting from there instead of from where it is now.
  const target = useRef<number | null>(null);
  const frame = useRef(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  const onScroll = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const element = ref.current;
      if (!element || element.clientHeight === 0) return;
      const next = Math.round(element.scrollTop / element.clientHeight);
      if (next === target.current) target.current = null;
      onIndexChange(Math.min(Math.max(0, next), lastIndex));
    });
  }, [ref, lastIndex, onIndexChange]);

  const onScrollEnd = useCallback(() => {
    target.current = null;
  }, []);

  const step = useCallback(
    (delta: number) => {
      const current = getIndex();
      const from = target.current ?? current;
      const to = Math.min(Math.max(0, from + delta), lastIndex);
      target.current = to === current ? null : to;
      scrollTo(to, true);
    },
    [getIndex, lastIndex, scrollTo],
  );

  return { onScroll, onScrollEnd, step };
}
