import { describe, expect, it } from 'vitest';

import { DOCS_URL, isOpenable, LICENSE_URL, NEW_ISSUE_URL, PROVIDER_ISSUE_URL } from './links';

const openable = (href: string) => isOpenable(href, ['https://www.tiktok.com']);

describe('isOpenable', () => {
  it('opens provider pages over HTTPS only', () => {
    expect(openable('https://www.tiktok.com/@someone/video/1')).toBe(true);
    expect(openable('https://m.tiktok.com/@someone')).toBe(true);
    expect(openable('http://www.tiktok.com/@someone')).toBe(false);
    expect(openable('https://tiktok.com.evil.example/')).toBe(false);
    expect(openable('not a link')).toBe(false);
  });

  it('opens every link the app shows', () => {
    for (const href of [DOCS_URL, LICENSE_URL, NEW_ISSUE_URL, PROVIDER_ISSUE_URL]) {
      expect(openable(href)).toBe(true);
    }
    expect(openable('https://github.com/davidniessen/doomscroll/pull/12')).toBe(true);
  });

  it('opens nothing else on the project’s hosts', () => {
    expect(openable('https://github.com/DavidNiessen')).toBe(false);
    expect(openable('https://github.com/DavidNiessen/doomscroll-evil')).toBe(false);
    expect(openable('https://github.com/someone/doomscroll')).toBe(false);
    expect(openable('https://github.com/DavidNiessen/doomscroll/../other')).toBe(false);
    expect(openable('https://niessen.dev/')).toBe(false);
    expect(openable('https://evil.doomscroll.niessen.dev/')).toBe(false);
    expect(openable('https://doomscroll.niessen.dev.evil.example/')).toBe(false);
    expect(openable('https://github.com:8443/DavidNiessen/doomscroll')).toBe(false);
  });
});
