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

  it('reads the latency', () => {
    expect(mockOptionsFromUrl('?mockLatency=200')).toEqual({ seeded: true, latencyMs: 200 });
  });
});

describe('takeMockOptionsFromUrl', () => {
  it('takes the mock options out of the URL and keeps the route', () => {
    window.history.replaceState(null, '', '/?mock=fresh&mockLatency=50&other=1#/settings?a=b');
    expect(takeMockOptionsFromUrl()).toEqual({ seeded: false, latencyMs: 50 });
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
