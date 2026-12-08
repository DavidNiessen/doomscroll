import { describe, expect, it } from 'vitest';

import { mergeStable } from './stableList';

interface Entry {
  key: string;
  value: number;
}

const keyOf = (entry: Entry) => entry.key;
const e = (key: string, value = 0): Entry => ({ key, value });

describe('mergeStable', () => {
  it('starts from the incoming list, without duplicates', () => {
    expect(mergeStable([], [e('a'), e('b'), e('a', 1)], keyOf)).toEqual([e('a'), e('b')]);
  });

  it('keeps entries in place and refreshes their data', () => {
    expect(mergeStable([e('a'), e('b')], [e('b', 2), e('a', 1)], keyOf)).toEqual([
      e('a', 1),
      e('b', 2),
    ]);
  });

  it('keeps entries that left the incoming list', () => {
    expect(mergeStable([e('a'), e('b'), e('c')], [e('a'), e('c')], keyOf)).toEqual([
      e('a'),
      e('b'),
      e('c'),
    ]);
  });

  it('appends new entries, wherever they arrive', () => {
    expect(mergeStable([e('a'), e('b')], [e('z'), e('a'), e('b'), e('c')], keyOf)).toEqual([
      e('a'),
      e('b'),
      e('z'),
      e('c'),
    ]);
  });
});
