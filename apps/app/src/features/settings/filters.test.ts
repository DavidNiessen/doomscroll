import { describe, expect, it } from 'vitest';

import { filterLabel, parseFilter } from './filters';

describe('parseFilter', () => {
  it('reads hashtags, creators and words', () => {
    expect(parseFilter('#Cats')).toEqual({ kind: 'hashtag', value: 'cats' });
    expect(parseFilter('  @Some.Creator ')).toEqual({ kind: 'creator', value: 'Some.Creator' });
    expect(parseFilter('spoilers  ahead')).toEqual({ kind: 'keyword', value: 'spoilers ahead' });
  });

  it('ignores empty input', () => {
    expect(parseFilter('')).toBeNull();
    expect(parseFilter('   ')).toBeNull();
    expect(parseFilter('#')).toBeNull();
    expect(parseFilter('@ ')).toBeNull();
  });

  it('labels rules the way they were typed', () => {
    expect(filterLabel({ kind: 'hashtag', value: 'cats' })).toBe('#cats');
    expect(filterLabel({ kind: 'creator', value: 'bob' })).toBe('@bob');
    expect(filterLabel({ kind: 'keyword', value: 'news' })).toBe('news');
  });
});
