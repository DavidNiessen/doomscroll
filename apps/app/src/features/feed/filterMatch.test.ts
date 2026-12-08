import { describe, expect, it } from 'vitest';

import { makeItem } from '@/mock/data';

import { containsWord, matchesRule } from './filterMatch';

describe('containsWord', () => {
  it('matches whole words only', () => {
    expect(containsWord('cats and dogs', 'cat')).toBe(false);
    expect(containsWord('a cat, a dog', 'cat')).toBe(true);
    expect(containsWord('concat cat', 'cat')).toBe(true);
    expect(containsWord('spoilers ahead!', 'spoilers ahead')).toBe(true);
  });

  it('treats letters of any script as word characters', () => {
    expect(containsWord('crème brûlée', 'crème')).toBe(true);
    expect(containsWord('écrème', 'crème')).toBe(false);
  });
});

describe('matchesRule', () => {
  const item = {
    ...makeItem('tiktok', { kind: 'forYou' }, 1),
    caption: 'Rating every Snack in town',
    hashtags: ['food', 'diy'],
    author: { id: 'x', handle: 'TinyKitchen', displayName: 'Tiny Kitchen', verified: false },
  };

  it('hides creators, on one provider or all', () => {
    expect(matchesRule(item, { kind: 'creator', value: '@tinykitchen' })).toBe(true);
    expect(matchesRule(item, { kind: 'creator', value: 'tinykitchen', provider: 'youtube' })).toBe(
      false,
    );
  });

  it('hides hashtags and keywords, ignoring case', () => {
    expect(matchesRule(item, { kind: 'hashtag', value: '#FOOD' })).toBe(true);
    expect(matchesRule(item, { kind: 'keyword', value: 'snack' })).toBe(true);
    expect(matchesRule(item, { kind: 'keyword', value: 'diy' })).toBe(true);
    expect(matchesRule(item, { kind: 'keyword', value: 'snacks' })).toBe(false);
  });
});
