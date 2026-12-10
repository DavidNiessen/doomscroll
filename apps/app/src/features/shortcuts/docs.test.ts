/**
 * The website lists every default shortcut too. This keeps that page in
 * step with the table: each line of the help has a row with the same words, and the
 * row names every key that the help shows.
 */
import { describe, expect, it } from 'vitest';

import { en } from '@/locales/en';

// The page as text, through Vite.
import page from '../../../../web/src/content/docs/docs/keyboard-shortcuts.mdx?raw';
import { bindingKeys, DEFAULT_SHORTCUTS, helpLines, type ShortcutGroup } from './shortcuts';

const GROUPS: readonly ShortcutGroup[] = ['videos', 'feeds', 'playback', 'app'];

/** The Markdown table rows, by the text of their last cell. */
function rows(markdown: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of markdown.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    // "| keys | does |" splits into ['', keys, does, ''].
    if (cells.length === 4 && cells[2]) found.set(cells[2], cells[1] ?? '');
  }
  return found;
}

/** `<kbd>Shift</kbd> <kbd>S</kbd>`, as the page writes a key combination. */
function written(keys: string[]): string {
  return keys
    .map((name) => `<kbd>${name.replace('<', '&lt;').replace('>', '&gt;')}</kbd>`)
    .join(' ');
}

describe('the keyboard shortcuts page', () => {
  const table = rows(page);

  for (const group of GROUPS) {
    for (const line of helpLines(group, DEFAULT_SHORTCUTS)) {
      const key = line.label.slice('shortcuts.'.length) as Exclude<
        keyof typeof en.shortcuts,
        'title' | 'groups'
      >;
      const label: string = en.shortcuts[key];
      it(`lists “${label}”`, () => {
        const keys = table.get(label);
        expect(keys, `no row for “${label}”`).toBeDefined();
        for (const binding of line.bindings) {
          // The page names both modifiers: ⌘ for Apple platforms and Ctrl.
          for (const mod of ['⌘', 'Ctrl']) {
            expect(keys).toContain(written(bindingKeys(binding, mod)));
          }
        }
      });
    }
  }
});
