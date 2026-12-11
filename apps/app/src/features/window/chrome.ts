import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect } from 'react';
import { create } from 'zustand';

import { api, EVENTS } from '@/lib/api';
import type { WindowButton } from '@/lib/bindings/WindowButton';
import type { WindowChrome } from '@/lib/bindings/WindowChrome';

/**
 * The title bar the app draws for its window, and the state of the window
 * that decides how it looks. Outside the desktop app, and with the system's
 * title bar, the app draws nothing.
 */
export interface ChromeState {
  chrome: WindowChrome;
  maximized: boolean;
  fullscreen: boolean;
  focused: boolean;
  /**
   * Surfaces that cover the app's headers and need light controls, such as
   * the viewer. Counted, so nested surfaces do not clear each other's.
   */
  darkSurfaces: number;
}

export const SYSTEM_CHROME: WindowChrome = {
  available: false,
  style: 'system',
  start: [],
  end: [],
  doubleClick: 'toggleMaximize',
  restartRequired: false,
};

export const useWindowChrome = create<ChromeState>()(() => ({
  chrome: SYSTEM_CHROME,
  maximized: false,
  fullscreen: false,
  focused: true,
  darkSurfaces: 0,
}));

/** Width of one Windows caption button, as Windows 11 draws them. */
export const WINDOWS_BUTTON_WIDTH = 46;
/** Size of one GTK header bar button, and the gap between two of them. */
export const LINUX_BUTTON_SIZE = 24;
export const LINUX_BUTTON_GAP = 6;
/** Between the GTK buttons and the window's edge. */
export const LINUX_EDGE_GAP = 10;
/**
 * What the traffic lights take up, from the window's left edge: 16px
 * before them and three lights 20px apart. Keep in step with
 * `TRAFFIC_LIGHTS_X` in `src-tauri/src/window.rs`.
 */
export const MACOS_TRAFFIC_LIGHTS_WIDTH = 70;

function linuxWidth(buttons: readonly WindowButton[]): number {
  if (buttons.length === 0) return 0;
  return (
    LINUX_EDGE_GAP + buttons.length * LINUX_BUTTON_SIZE + (buttons.length - 1) * LINUX_BUTTON_GAP
  );
}

/** Whether the app draws a title bar right now; not in full screen. */
export function drawsTitleBar(state: Pick<ChromeState, 'chrome' | 'fullscreen'>): boolean {
  return state.chrome.style !== 'system' && !state.fullscreen;
}

/**
 * How much of the top edge of the window, in CSS pixels from its left
 * (start) and right (end) corners, the window controls take up. Headers
 * along that edge keep their content out of it.
 */
export function chromeInsets(state: Pick<ChromeState, 'chrome' | 'fullscreen'>): {
  start: number;
  end: number;
} {
  if (!drawsTitleBar(state)) return { start: 0, end: 0 };
  const { chrome } = state;
  switch (chrome.style) {
    case 'macos':
      return { start: MACOS_TRAFFIC_LIGHTS_WIDTH, end: 0 };
    case 'windows':
      return {
        start: chrome.start.length * WINDOWS_BUTTON_WIDTH,
        end: chrome.end.length * WINDOWS_BUTTON_WIDTH,
      };
    case 'linux':
      return { start: linuxWidth(chrome.start), end: linuxWidth(chrome.end) };
    case 'system':
      return { start: 0, end: 0 };
  }
}

/** The insets of {@link chromeInsets}, for components. */
export function useChromeInsets(): { start: number; end: number } {
  const chrome = useWindowChrome((state) => state.chrome);
  const fullscreen = useWindowChrome((state) => state.fullscreen);
  return chromeInsets({ chrome, fullscreen });
}

/**
 * Tells the page what the title bar takes up: `data-chrome` on the root
 * element names the style while the app draws one (the `chrome:` variant
 * in `global.css`), and `--ds-chrome-start` and `--ds-chrome-end` hold the
 * insets.
 */
export function applyChromeToDocument(
  state: Pick<ChromeState, 'chrome' | 'fullscreen'>,
  root: HTMLElement = document.documentElement,
): void {
  const { start, end } = chromeInsets(state);
  if (drawsTitleBar(state)) root.dataset.chrome = state.chrome.style;
  else delete root.dataset.chrome;
  root.style.setProperty('--ds-chrome-start', `${String(start)}px`);
  root.style.setProperty('--ds-chrome-end', `${String(end)}px`);
}

/** Reads whether the window is maximized, full screen and focused. */
export async function readWindowState(): Promise<void> {
  const window = getCurrentWindow();
  const [maximized, fullscreen, focused] = await Promise.all([
    window.isMaximized(),
    window.isFullscreen(),
    window.isFocused(),
  ]);
  useWindowChrome.setState({ maximized, fullscreen, focused });
}

/**
 * Asks the backend which title bar to draw and follows it and the
 * window's state from then on. The app starts it once, before it renders,
 * so the first frame already leaves room for the controls. Resolves to a
 * function that stops following.
 */
export async function startWindowChrome(): Promise<() => void> {
  const stops: (() => void)[] = [
    useWindowChrome.subscribe((state) => {
      applyChromeToDocument(state);
    }),
  ];
  const stop = () => {
    for (const stopOne of stops.splice(0)) stopOne();
  };
  applyChromeToDocument(useWindowChrome.getState());
  if (!('__TAURI_INTERNALS__' in window)) return stop;

  try {
    const chrome = await api.window.chrome();
    useWindowChrome.setState({ chrome });
    if (!chrome.available) return stop;

    const current = getCurrentWindow();
    stops.push(
      await listen<WindowChrome>(EVENTS.windowChromeChanged, ({ payload }) => {
        useWindowChrome.setState({ chrome: payload });
      }),
      await current.onResized(() => {
        void readWindowState();
      }),
      await current.onFocusChanged(({ payload: focused }) => {
        useWindowChrome.setState({ focused });
      }),
    );
    await readWindowState();
  } catch (error) {
    // Without it the system's title bar stays; nothing else depends on it.
    console.error('Could not set up the title bar', error);
  }
  return stop;
}

/** Minimizes, maximizes or closes the window, for the window controls. */
export function runWindowButton(button: WindowButton): Promise<void> {
  const current = getCurrentWindow();
  switch (button) {
    case 'minimize':
      return current.minimize();
    case 'maximize':
      return current.toggleMaximize();
    case 'close':
      return current.close();
  }
}

/**
 * Marks a surface that covers the app's headers with dark colours, such as
 * the viewer, while it is mounted: the window controls turn light on it.
 */
export function useDarkChromeSurface(): void {
  useEffect(() => {
    useWindowChrome.setState((state) => ({ darkSurfaces: state.darkSurfaces + 1 }));
    return () => {
      useWindowChrome.setState((state) => ({ darkSurfaces: state.darkSurfaces - 1 }));
    };
  }, []);
}
