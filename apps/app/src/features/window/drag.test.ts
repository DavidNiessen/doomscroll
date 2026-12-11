import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { WindowChrome } from '@/lib/bindings/WindowChrome';
import { installMockBackend } from '@/mock/install';

import { SYSTEM_CHROME, useWindowChrome } from './chrome';
import { installDragRegions, isDragTarget } from './drag';

let stop: () => void;
let region: HTMLElement;

beforeEach(() => {
  stop = installDragRegions();
  document.body.innerHTML = `
    <header data-window-drag>
      <h1 id="title">Everything <span id="inner">board</span></h1>
      <button id="button" type="button"><svg id="icon"></svg></button>
      <a id="link" href="#x">Link</a>
      <div id="tabbable" tabindex="0">Focusable</div>
      <div id="untabbable" tabindex="-1">Not in the tab order</div>
    </header>
    <p id="outside">Body</p>`;
  region = document.querySelector('header')!;
});

afterEach(() => {
  stop();
  document.body.innerHTML = '';
  useWindowChrome.setState({ chrome: SYSTEM_CHROME, fullscreen: false });
});

function el(id: string): HTMLElement {
  return document.getElementById(id)!;
}

function use(chrome: Partial<WindowChrome>) {
  const backend = installMockBackend({ chrome: { style: 'windows' } });
  useWindowChrome.setState({ chrome: { ...SYSTEM_CHROME, available: true, ...chrome } });
  return backend;
}

function press(target: Element, type: 'mousedown' | 'mouseup', detail = 1, at = 10) {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      detail,
      clientX: at,
      clientY: at,
    }),
  );
}

describe('isDragTarget', () => {
  it('takes what a drag region holds, unless something interactive is in between', () => {
    expect(isDragTarget(region)).toBe(true);
    expect(isDragTarget(el('title'))).toBe(true);
    expect(isDragTarget(el('inner'))).toBe(true);
    expect(isDragTarget(el('untabbable'))).toBe(true);
    expect(isDragTarget(el('button'))).toBe(false);
    expect(isDragTarget(el('icon'))).toBe(false);
    expect(isDragTarget(el('link'))).toBe(false);
    expect(isDragTarget(el('tabbable'))).toBe(false);
    expect(isDragTarget(el('outside'))).toBe(false);
    expect(isDragTarget(null)).toBe(false);
  });
});

describe('installDragRegions', () => {
  it('moves the window from a drag region, and nowhere else', async () => {
    const backend = use({ style: 'windows', end: ['close'] });
    press(el('title'), 'mousedown');
    await waitFor(() => {
      expect(backend.window.drags).toBe(1);
    });
    press(el('button'), 'mousedown');
    press(el('outside'), 'mousedown');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(backend.window.drags).toBe(1);
  });

  it('does nothing while the system draws the title bar', async () => {
    const backend = use({ style: 'system' });
    press(el('title'), 'mousedown');
    press(el('title'), 'mousedown', 2);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(backend.window.drags).toBe(0);
    expect(backend.window.maximized).toBe(false);
  });

  it('does what the system does on a double click, on the press', async () => {
    const backend = use({ style: 'linux', end: ['close'], doubleClick: 'toggleMaximize' });
    press(el('title'), 'mousedown', 2);
    await waitFor(() => {
      expect(backend.window.maximized).toBe(true);
    });

    useWindowChrome.setState({
      chrome: { ...useWindowChrome.getState().chrome, doubleClick: 'minimize' },
    });
    press(el('title'), 'mousedown', 2);
    await waitFor(() => {
      expect(backend.window.minimized).toBe(true);
    });
  });

  it('acts on a double click on macOS only when the button comes up where it went down', async () => {
    const backend = use({ style: 'macos', doubleClick: 'toggleMaximize' });
    press(el('title'), 'mousedown', 2);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(backend.window.maximized).toBe(false);

    // The mouse moved: no zoom.
    press(el('title'), 'mouseup', 2, 40);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(backend.window.maximized).toBe(false);

    press(el('title'), 'mousedown', 2);
    press(el('title'), 'mouseup', 2);
    await waitFor(() => {
      expect(backend.window.maximized).toBe(true);
    });
  });

  it('opens the window menu for a right click on Windows', async () => {
    const backend = use({ style: 'windows', end: ['close'] });
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 30,
      clientY: 12,
    });
    el('title').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(backend.window.menuAt).toEqual({ x: 30, y: 12 });
    });

    // GTK's menu only opens for its own events: leave the right click be.
    use({ style: 'linux', end: ['close'] });
    const linux = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    el('title').dispatchEvent(linux);
    expect(linux.defaultPrevented).toBe(false);
  });
});
