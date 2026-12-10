import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks';

import type { WindowButton } from '@/lib/bindings/WindowButton';

import { MockBackend, type MockChrome, type MockOptions } from './backend';

declare global {
  interface Window {
    /** The mock backend, for end-to-end tests to inspect and drive. */
    __DOOMSCROLL_MOCK__?: MockBackend;
  }
}

/**
 * Answers every `invoke` from a {@link MockBackend} instead of Rust. Used
 * when the UI runs outside Tauri (`pnpm dev:ui`) and in tests.
 */
export function installMockBackend(options: MockOptions = {}): MockBackend {
  const backend = new MockBackend(options);
  mockWindows('main');
  mockIPC((command, args) => backend.handle(command, (args ?? {}) as Record<string, unknown>), {
    shouldMockEvents: true,
  });
  window.__DOOMSCROLL_MOCK__ = backend;
  return backend;
}

/**
 * Undoes {@link installMockBackend}. Call it only once nothing that
 * listens for events is mounted any more: unsubscribing needs the mocks.
 */
export function uninstallMockBackend(): void {
  clearMocks();
  delete window.__DOOMSCROLL_MOCK__;
}

/** The query parameters that configure the mock backend. */
const MOCK_PARAMS = [
  'mock',
  'mockLatency',
  'mockUpdate',
  'mockChrome',
  'mockChromeLayout',
] as const;

/**
 * Reads the mock options from the page URL, then takes them out of it.
 * The hash router adds the page's own query to the search of every route,
 * so left in place `?mock=fresh` would also show up as a search parameter
 * of, say, `#/settings?section=about`.
 */
export function takeMockOptionsFromUrl(): MockOptions {
  const options = mockOptionsFromUrl();
  const url = new URL(window.location.href);
  for (const param of MOCK_PARAMS) url.searchParams.delete(param);
  if (url.href !== window.location.href) {
    window.history.replaceState(window.history.state, '', url);
  }
  return options;
}

/** Options from the page URL, so tests can pick a starting state. */
export function mockOptionsFromUrl(search = window.location.search): MockOptions {
  const params = new URLSearchParams(search);
  const latency = Number(params.get('mockLatency'));
  const update = params.get('mockUpdate');
  const chrome = chromeFromParams(params);
  return {
    seeded: params.get('mock') !== 'fresh',
    ...(latency > 0 ? { latencyMs: latency } : {}),
    // `?mockUpdate=0.2.0` offers that version, `?mockUpdate=none` none.
    ...(update === null ? {} : { update: update === 'none' ? null : update }),
    ...(chrome ? { chrome } : {}),
  };
}

const BUTTONS = new Set<string>(['minimize', 'maximize', 'close']);

function buttons(names: string): WindowButton[] {
  return names.split(',').filter((name): name is WindowButton => BUTTONS.has(name));
}

/**
 * `?mockChrome=windows`, `macos` or `linux` acts as the desktop app on that
 * system; `&mockChromeLayout=close:minimize` moves the controls, as GTK's
 * decoration layout does.
 */
function chromeFromParams(params: URLSearchParams): MockChrome | undefined {
  const style = params.get('mockChrome');
  if (style !== 'windows' && style !== 'macos' && style !== 'linux') return undefined;
  const layout = params.get('mockChromeLayout');
  if (layout === null) return { style };
  const [start = '', end = ''] = layout.split(':');
  return { style, start: buttons(start), end: buttons(end) };
}
