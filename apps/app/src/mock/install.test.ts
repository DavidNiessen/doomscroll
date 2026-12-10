import { afterEach, describe, expect, it } from 'vitest';

import { mockOptionsFromUrl, takeMockOptionsFromUrl } from './install';

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('mockOptionsFromUrl', () => {
  it('starts seeded, unless asked to start fresh', () => {
    expect(mockOptionsFromUrl('')).toEqual({ seeded: true });
    expect(mockOptionsFromUrl('?mock=fresh')).toEqual({ seeded: false });
  });

  it('reads the latency and the update on offer', () => {
    expect(mockOptionsFromUrl('?mockLatency=200&mockUpdate=0.2.0')).toEqual({
      seeded: true,
      latencyMs: 200,
      update: '0.2.0',
    });
    expect(mockOptionsFromUrl('?mockUpdate=none')).toMatchObject({ update: null });
  });

  it('reads the system whose title bar the app draws', () => {
    expect(mockOptionsFromUrl('?mockChrome=windows')).toMatchObject({
      chrome: { style: 'windows' },
    });
    expect(
      mockOptionsFromUrl('?mockChrome=linux&mockChromeLayout=close,bogus:minimize,maximize'),
    ).toMatchObject({
      chrome: { style: 'linux', start: ['close'], end: ['minimize', 'maximize'] },
    });
    expect(mockOptionsFromUrl('?mockChrome=amiga')).not.toHaveProperty('chrome');
  });
});

describe('takeMockOptionsFromUrl', () => {
  it('takes the mock options out of the URL and keeps the route', () => {
    window.history.replaceState(null, '', '/?mock=fresh&mockUpdate=0.2.0&other=1#/settings?a=b');
    expect(takeMockOptionsFromUrl()).toEqual({ seeded: false, update: '0.2.0' });
    expect(window.location.search).toBe('?other=1');
    expect(window.location.hash).toBe('#/settings?a=b');
  });

  it('leaves a URL without them alone', () => {
    window.history.replaceState({ key: 'kept' }, '', '/#/library');
    takeMockOptionsFromUrl();
    expect(window.location.href).toMatch(/\/#\/library$/);
    expect(window.history.state).toEqual({ key: 'kept' });
  });
});
