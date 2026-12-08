import { describe, expect, it } from 'vitest';

import { readParams, replyTarget } from './page';

describe('replyTarget', () => {
  it('answers an app on a real origin there', () => {
    expect(replyTarget('http://tauri.localhost')).toBe('http://tauri.localhost');
    expect(replyTarget('http://localhost:1420')).toBe('http://localhost:1420');
  });

  it('answers an app with an opaque origin with "*"', () => {
    expect(replyTarget('null')).toBe('*');
  });
});

describe('readParams', () => {
  it('reads the video and whether to start muted', () => {
    expect(readParams('?v=dQw4w9WgXcQ&muted=1')).toEqual({ videoId: 'dQw4w9WgXcQ', muted: true });
    expect(readParams('?v=dQw4w9WgXcQ')).toEqual({ videoId: 'dQw4w9WgXcQ', muted: false });
  });

  it('refuses anything that is not a video id', () => {
    expect(readParams('')).toBeNull();
    expect(readParams('?v=short')).toBeNull();
    expect(readParams('?v=../../evil')).toBeNull();
  });
});
