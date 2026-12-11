/**
 * Marks an element as title bar: pressing on it, or on what it holds, moves
 * the window, unless the press lands on something interactive. Spread it
 * onto headers along the window's top edge. `features/window/drag.ts`
 * gives it its behaviour, only while the app draws the title bar.
 */
export const DRAG_REGION = { 'data-window-drag': '' } as const;

/**
 * Whether an event comes from the title bar: the window controls or a
 * drag region. Dialogs stay open for those, as they would for the
 * system's title bar.
 */
export function isWindowChromeEvent(event: { target: EventTarget | null }): boolean {
  return (
    event.target instanceof Element &&
    event.target.closest('[data-window-chrome], [data-window-drag]') !== null
  );
}

/** For a dialog's `onPointerDownOutside` and `onFocusOutside`. */
export function keepOpenForWindowChrome(event: Event): void {
  if (isWindowChromeEvent(event)) event.preventDefault();
}
