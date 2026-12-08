import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks';

import { MockBackend, type MockOptions } from './backend';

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

/** Options from the page URL, so tests can pick a starting state. */
export function mockOptionsFromUrl(search = window.location.search): MockOptions {
  const params = new URLSearchParams(search);
  const latency = Number(params.get('mockLatency'));
  return {
    seeded: params.get('mock') !== 'fresh',
    ...(latency > 0 ? { latencyMs: latency } : {}),
  };
}
