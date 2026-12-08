import { describe, expect, it } from 'vitest';

import { buildSource, sourceValue } from './source';

describe('buildSource', () => {
  it('accepts tags and handles with or without their prefix', () => {
    expect(buildSource('hashtag', ' #cats ')).toEqual({ kind: 'hashtag', tag: 'cats' });
    expect(buildSource('hashtag', 'street food')).toEqual({ kind: 'hashtag', tag: 'streetfood' });
    expect(buildSource('creator', '@some.one')).toEqual({ kind: 'creator', handle: 'some.one' });
  });

  it('keeps search queries as typed', () => {
    expect(buildSource('search', '  pasta recipes ')).toEqual({
      kind: 'search',
      query: 'pasta recipes',
    });
  });

  it('rejects empty values', () => {
    expect(buildSource('hashtag', '#')).toBeNull();
    expect(buildSource('creator', ' ')).toBeNull();
    expect(buildSource('search', '')).toBeNull();
  });

  it('needs no value for For You and Following', () => {
    expect(buildSource('forYou', 'ignored')).toEqual({ kind: 'forYou' });
    expect(buildSource('following', '')).toEqual({ kind: 'following' });
  });

  it('round-trips through sourceValue', () => {
    const source = buildSource('creator', 'abc');
    expect(source && sourceValue(source)).toBe('abc');
  });
});
