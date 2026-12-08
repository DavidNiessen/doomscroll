import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

import { uninstallMockBackend } from '@/mock/install';

// Testing Library only unmounts by itself when test globals are on; they
// are off here, so unmount every rendered tree after each test. Without
// this, apps from earlier tests keep running (and navigating) in the
// background. The mock backend goes last: unmounting unsubscribes from
// events, which needs it.
afterEach(() => {
  cleanup();
  uninstallMockBackend();
  window.location.hash = '';
});

// jsdom lacks these browser APIs; minimal stand-ins keep components working.

// jsdom declares it but leaves it undefined.
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  });
}

class NoopObserver {
  observe(): void {
    // Nothing is ever reported.
  }
  unobserve(): void {
    // Nothing to stop.
  }
  disconnect(): void {
    // Nothing to stop.
  }
  takeRecords(): [] {
    return [];
  }
}

if (!('IntersectionObserver' in window)) {
  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    value: NoopObserver,
  });
}
if (!('ResizeObserver' in window)) {
  Object.defineProperty(window, 'ResizeObserver', { configurable: true, value: NoopObserver });
}

window.scrollTo = () => undefined;
Element.prototype.scrollTo = () => undefined;
Element.prototype.scrollIntoView = () => undefined;
HTMLMediaElement.prototype.play = () => Promise.resolve();
HTMLMediaElement.prototype.pause = () => undefined;
HTMLMediaElement.prototype.load = () => undefined;
