import { emit } from '@tauri-apps/api/event';
import { afterEach, describe, expect, it } from 'vitest';

import { EVENTS } from '@/lib/api';
import type { WindowChrome } from '@/lib/bindings/WindowChrome';
import { installMockBackend } from '@/mock/install';

import {
  applyChromeToDocument,
  chromeInsets,
  startWindowChrome,
  SYSTEM_CHROME,
  useWindowChrome,
} from './chrome';

function chrome(overrides: Partial<WindowChrome>): WindowChrome {
  return { ...SYSTEM_CHROME, available: true, ...overrides };
}

const ALL = ['minimize', 'maximize', 'close'] as const;

afterEach(() => {
  useWindowChrome.setState({
    chrome: SYSTEM_CHROME,
    maximized: false,
    fullscreen: false,
    focused: true,
    darkSurfaces: 0,
  });
  applyChromeToDocument(useWindowChrome.getState());
});

describe('chromeInsets', () => {
  it('leaves room for Windows caption buttons', () => {
    expect(
      chromeInsets({ chrome: chrome({ style: 'windows', end: [...ALL] }), fullscreen: false }),
    ).toEqual({
      start: 0,
      end: 138,
    });
  });

  it('leaves room for GTK buttons where the layout puts them', () => {
    const gnome = chrome({ style: 'linux', end: ['close'] });
    expect(chromeInsets({ chrome: gnome, fullscreen: false })).toEqual({ start: 0, end: 34 });
    const left = chrome({ style: 'linux', start: [...ALL] });
    expect(chromeInsets({ chrome: left, fullscreen: false })).toEqual({ start: 94, end: 0 });
  });

  it('leaves room for the traffic lights on macOS', () => {
    expect(chromeInsets({ chrome: chrome({ style: 'macos' }), fullscreen: false })).toEqual({
      start: 70,
      end: 0,
    });
  });

  it('leaves none with the system title bar or in full screen', () => {
    expect(chromeInsets({ chrome: SYSTEM_CHROME, fullscreen: false })).toEqual({
      start: 0,
      end: 0,
    });
    const windows = chrome({ style: 'windows', end: [...ALL] });
    expect(chromeInsets({ chrome: windows, fullscreen: true })).toEqual({ start: 0, end: 0 });
  });
});

describe('applyChromeToDocument', () => {
  it('names the style and sets the insets while the app draws the title bar', () => {
    const root = document.createElement('div');
    applyChromeToDocument(
      { chrome: chrome({ style: 'windows', end: [...ALL] }), fullscreen: false },
      root,
    );
    expect(root.dataset.chrome).toBe('windows');
    expect(root.style.getPropertyValue('--ds-chrome-end')).toBe('138px');
    expect(root.style.getPropertyValue('--ds-chrome-start')).toBe('0px');

    applyChromeToDocument(
      { chrome: chrome({ style: 'windows', end: [...ALL] }), fullscreen: true },
      root,
    );
    expect(root.dataset.chrome).toBeUndefined();
    expect(root.style.getPropertyValue('--ds-chrome-end')).toBe('0px');
  });
});

describe('startWindowChrome', () => {
  it('draws nothing in a browser or on a phone', async () => {
    installMockBackend();
    const stop = await startWindowChrome();
    expect(useWindowChrome.getState().chrome).toMatchObject({ available: false, style: 'system' });
    expect(document.documentElement.dataset.chrome).toBeUndefined();
    stop();
  });

  it('follows the backend and the window', async () => {
    const backend = installMockBackend({ chrome: { style: 'windows' } });
    backend.window.maximized = true;
    const stop = await startWindowChrome();
    expect(useWindowChrome.getState()).toMatchObject({
      chrome: { style: 'windows', end: ['minimize', 'maximize', 'close'] },
      maximized: true,
    });
    expect(document.documentElement.dataset.chrome).toBe('windows');

    // The settings switched to the system's title bar.
    await emit(EVENTS.windowChromeChanged, chrome({ style: 'system' }));
    expect(useWindowChrome.getState().chrome.style).toBe('system');
    expect(document.documentElement.dataset.chrome).toBeUndefined();

    stop();
    await emit(EVENTS.windowChromeChanged, chrome({ style: 'linux', end: ['close'] }));
    expect(useWindowChrome.getState().chrome.style).toBe('system');
  });
});
