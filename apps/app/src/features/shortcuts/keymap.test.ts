import { describe, expect, it } from 'vitest';

import {
  addKey,
  CONFIGURABLE,
  type CustomBindings,
  holderOf,
  isCustomized,
  keysOf,
  recordKey,
  removeKey,
  resetKeys,
  resolveKeymap,
  setKeys,
} from './keymap';
import { actionFor, DEFAULT_SHORTCUTS, type KeyInput } from './shortcuts';

const press = (value: string, extra: Partial<KeyInput> = {}): KeyInput => ({
  key: value,
  code: '',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

const stored = (key: string, shift = false, mod = false) => ({ key, shift, mod });

describe('resolveKeymap', () => {
  it('keeps the defaults when nothing changed', () => {
    expect(resolveKeymap({})).toEqual(DEFAULT_SHORTCUTS);
  });

  it('gives a changed action exactly its own keys', () => {
    const keymap = resolveKeymap({ next: [stored('j'), stored('ArrowDown')] });
    expect(keysOf(keymap, 'next')).toEqual([{ key: 'j' }, { key: 'ArrowDown' }]);
    expect(actionFor(press('j'), keymap)).toEqual({ action: 'next' });
    expect(actionFor(press('s'), keymap)).toBeNull();
  });

  it('leaves an action without keys when its list is empty', () => {
    const keymap = resolveKeymap({ copyLink: [] });
    expect(keysOf(keymap, 'copyLink')).toEqual([]);
    expect(actionFor(press('c'), keymap)).toBeNull();
  });

  it('takes a changed key from the action that has it by default', () => {
    // A later version may give an untouched action a key the user already took.
    const keymap = resolveKeymap({ refresh: [stored('w')] });
    expect(actionFor(press('w'), keymap)).toEqual({ action: 'refresh' });
    expect(keysOf(keymap, 'previous')).toEqual([{ key: 'ArrowUp' }]);
  });

  it('gives a key two changed actions share to the first', () => {
    const keymap = resolveKeymap({ save: [stored('q')], open: [stored('q')] });
    expect(actionFor(press('q'), keymap)).toEqual({ action: 'save' });
    expect(keysOf(keymap, 'open')).toEqual([]);
  });

  it('reads letters and Shift in their one spelling', () => {
    const keymap = resolveKeymap({ save: [stored('Q', true), stored('?', true)] });
    expect(keysOf(keymap, 'save')).toEqual([{ key: 'q', shift: true }, { key: '?' }]);
    expect(actionFor(press('Q', { shiftKey: true }), keymap)).toEqual({ action: 'save' });
  });

  it('ignores what it cannot use', () => {
    const custom = {
      // Not an action of this version.
      zoom: [stored('z')],
      // The feed numbers cannot be changed.
      focusFeed: [stored('f')],
      // Not a list.
      save: 'q',
      open: [stored(''), stored('Tab'), stored('3'), { key: 7 }, null, stored('o'), stored('o')],
    } as unknown as CustomBindings;
    const keymap = resolveKeymap(custom);
    expect(keymap.find((shortcut) => shortcut.action === 'focusFeed')?.bindings).toEqual([
      { digits: true },
    ]);
    expect(keysOf(keymap, 'save')).toEqual([{ key: 'b' }]);
    expect(keysOf(keymap, 'open')).toEqual([{ key: 'o' }]);
    expect(actionFor(press('z'), keymap)).toBeNull();
  });

  it('keeps the feed numbers whatever else changes', () => {
    const keymap = resolveKeymap({ restart: [stored('Home')] });
    expect(actionFor(press('3', { code: 'Digit3' }), keymap)).toEqual({
      action: 'focusFeed',
      digit: 3,
    });
  });
});

describe('editing', () => {
  const defaults = resolveKeymap({});

  it('adds a key and takes it from the action that had it', () => {
    const custom = addKey({}, defaults, 'save', { key: 's' });
    expect(custom).toEqual({
      next: [stored('ArrowDown')],
      save: [stored('b'), stored('s')],
    });
    const keymap = resolveKeymap(custom);
    expect(actionFor(press('s'), keymap)).toEqual({ action: 'save' });
    expect(holderOf(keymap, { key: 's' })?.action).toBe('save');
  });

  it('adds nothing twice', () => {
    expect(addKey({}, defaults, 'save', { key: 'B' })).toEqual({});
  });

  it('stores nothing for keys equal to the defaults', () => {
    const removed = removeKey({}, defaults, 'next', { key: 'ArrowDown' });
    expect(removed).toEqual({ next: [stored('s')] });
    const back = addKey(removed, resolveKeymap(removed), 'next', { key: 'ArrowDown' });
    expect(back).toEqual({});
    expect(isCustomized(back, 'next')).toBe(false);
  });

  it('removes a key, down to none', () => {
    const custom = setKeys({}, 'copyLink', []);
    expect(custom).toEqual({ copyLink: [] });
    expect(isCustomized(custom, 'copyLink')).toBe(true);
  });

  it('gives an action its defaults back', () => {
    const custom = addKey({}, defaults, 'save', { key: 'q' });
    expect(resetKeys(custom, 'save')).toEqual({});
  });

  it('can change every action but the feed numbers', () => {
    const actions = CONFIGURABLE.map((shortcut) => shortcut.action);
    expect(actions).not.toContain('focusFeed');
    expect(actions).not.toContain('listenFeed');
    expect(actions).toHaveLength(DEFAULT_SHORTCUTS.length - 2);
  });
});

describe('recordKey', () => {
  it('records a key with its modifiers', () => {
    expect(recordKey(press('W'))).toEqual({ binding: { key: 'w' } });
    expect(recordKey(press('W', { shiftKey: true }))).toEqual({
      binding: { key: 'w', shift: true },
    });
    expect(recordKey(press('k', { metaKey: true }))).toEqual({ binding: { key: 'k', mod: true } });
    expect(recordKey(press('k', { ctrlKey: true }))).toEqual({ binding: { key: 'k', mod: true } });
    expect(recordKey(press('PageDown'))).toEqual({ binding: { key: 'PageDown' } });
  });

  it('records symbols without the Shift that typed them', () => {
    expect(recordKey(press('?', { shiftKey: true }))).toEqual({ binding: { key: '?' } });
  });

  it('waits for a key while only modifiers are down', () => {
    expect(recordKey(press('Shift', { shiftKey: true }))).toBeNull();
    expect(recordKey(press('Control', { ctrlKey: true }))).toBeNull();
    expect(recordKey(press('Dead'))).toBeNull();
  });

  it('refuses keys that cannot be shortcuts', () => {
    expect(recordKey(press('Tab'))).toEqual({ rejected: 'tab' });
    expect(recordKey(press('Tab', { shiftKey: true }))).toEqual({ rejected: 'tab' });
    expect(recordKey(press('q', { altKey: true }))).toEqual({ rejected: 'alt' });
    expect(recordKey(press('4', { code: 'Digit4' }))).toEqual({ rejected: 'digit' });
    expect(recordKey(press('4', { code: 'Numpad4' }))).toEqual({ rejected: 'digit' });
    expect(recordKey(press('$', { code: 'Digit4', shiftKey: true }))).toEqual({
      rejected: 'digit',
    });
  });

  it('lets the digits be shortcuts with ⌘ or Ctrl, and 0 alone', () => {
    expect(recordKey(press('4', { code: 'Digit4', ctrlKey: true }))).toEqual({
      binding: { key: '4', mod: true },
    });
    expect(recordKey(press('0', { code: 'Digit0' }))).toEqual({ binding: { key: '0' } });
  });
});
