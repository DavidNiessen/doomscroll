import { describe, expect, it } from 'vitest';

import { de } from './de';
import { en } from './en';

interface Tree {
  readonly [key: string]: string | Tree;
}

/** Every leaf of a translation tree as `path → text`. */
function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{\s*(\w+)[^}]*\}\}/g)].map((m) => m[1] ?? '').sort();
}

const english = flatten(en);

describe.each([['de', flatten(de)]])('%s translation', (_language, strings) => {
  it('has exactly the English keys', () => {
    expect([...strings.keys()].sort()).toEqual([...english.keys()].sort());
  });

  it('uses the same placeholders as English', () => {
    for (const [key, text] of english) {
      expect(placeholders(strings.get(key) ?? ''), key).toEqual(placeholders(text));
    }
  });

  it('has no empty strings', () => {
    for (const [key, text] of strings) expect(text.trim(), key).not.toBe('');
  });
});
