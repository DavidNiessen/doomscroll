import { describe, expect, it } from 'vitest';

import { detectPlatform } from './platform';

describe('detectPlatform', () => {
  it('reads common desktop browsers', () => {
    expect(
      detectPlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
      ),
    ).toBe('macos');
    expect(
      detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36'),
    ).toBe('windows');
    expect(detectPlatform('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Firefox/140.0')).toBe('linux');
  });

  it('trusts the client hint where there is one', () => {
    expect(detectPlatform('Mozilla/5.0 (X11; Linux x86_64)', 'Windows')).toBe('windows');
  });

  it('tells phones apart from the desktop systems they are built on', () => {
    expect(
      detectPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140.0 Mobile Safari/537.36'),
    ).toBe('android');
    expect(
      detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148'),
    ).toBe('ios');
  });

  it('gives up on anything else', () => {
    expect(detectPlatform('curl/8.0')).toBeNull();
  });
});
