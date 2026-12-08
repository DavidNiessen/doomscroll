import { useCallback, useEffect, useRef } from 'react';

/**
 * Calls `onVisible` whenever the element the returned ref is attached to
 * comes within `margin` of the viewport, e.g. to load the next page.
 *
 * Change `generation` when the content grew (e.g. a page arrived): the
 * observer restarts, so a sentinel that is still in view fires again.
 */
export function useSentinel(
  onVisible: () => void,
  {
    enabled = true,
    margin = '600px',
    generation = 0,
    root = null,
  }: {
    enabled?: boolean;
    margin?: string;
    generation?: number;
    /** The scrolling ancestor; the viewport if `null`. */
    root?: Element | null;
  } = {},
) {
  const callback = useRef(onVisible);
  useEffect(() => {
    callback.current = onVisible;
  }, [onVisible]);

  const observer = useRef<IntersectionObserver | null>(null);
  useEffect(
    () => () => {
      observer.current?.disconnect();
    },
    [],
  );

  return useCallback(
    (element: Element | null) => {
      observer.current?.disconnect();
      observer.current = null;
      if (!element || !enabled) return;
      observer.current = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) callback.current();
        },
        { root, rootMargin: margin },
      );
      observer.current.observe(element);
    },
    // `generation` restarts the observer on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, margin, generation, root],
  );
}
