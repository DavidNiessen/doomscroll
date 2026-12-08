import { describe, expect, it } from 'vitest';

import {
  actionFor,
  type Binding,
  bindingKeys,
  helpLines,
  isEditable,
  type KeyInput,
  shortcutHint,
  SHORTCUTS,
} from './shortcuts';

const key = (value: string, extra: Partial<KeyInput> = {}): KeyInput => ({
  key: value,
  code: '',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe('actionFor', () => {
  it('maps vim keys and arrows to the same actions', () => {
    expect(actionFor(key('j'))).toEqual({ action: 'next' });
    expect(actionFor(key('ArrowDown'))).toEqual({ action: 'next' });
    expect(actionFor(key('h'))).toEqual({ action: 'leftFeed' });
  });

  it('reads letters whatever Caps Lock says', () => {
    expect(actionFor(key('J'))).toEqual({ action: 'next' });
  });

  it('tells letters with Shift apart', () => {
    expect(actionFor(key('J', { shiftKey: true }))).toEqual({ action: 'nextAll' });
    expect(actionFor(key('ArrowDown', { shiftKey: true }))).toEqual({ action: 'nextAll' });
    expect(actionFor(key('H', { shiftKey: true }))).toEqual({ action: 'moveFeedLeft' });
    expect(actionFor(key('R', { shiftKey: true }))).toEqual({ action: 'repeat' });
    expect(actionFor(key('r'))).toEqual({ action: 'refresh' });
    expect(actionFor(key(' ', { shiftKey: true }))).toEqual({ action: 'pauseAll' });
    expect(actionFor(key(' '))).toEqual({ action: 'playPause' });
  });

  it('reads symbols however the layout types them', () => {
    // `<` is Shift+, on US keyboards and a key of its own on German ones.
    expect(actionFor(key('<', { shiftKey: true }))).toEqual({ action: 'slower' });
    expect(actionFor(key('<'))).toEqual({ action: 'slower' });
    expect(actionFor(key('>', { shiftKey: true }))).toEqual({ action: 'faster' });
    expect(actionFor(key('+', { shiftKey: true }))).toEqual({ action: 'volumeUp' });
    expect(actionFor(key('+'))).toEqual({ action: 'volumeUp' });
    expect(actionFor(key('='))).toEqual({ action: 'volumeUp' });
    expect(actionFor(key('-'))).toEqual({ action: 'volumeDown' });
    expect(actionFor(key('?', { shiftKey: true }))).toEqual({ action: 'help' });
    expect(actionFor(key(','))).toEqual({ action: 'seekBack' });
  });

  it('opens the palette with the platform modifier', () => {
    expect(actionFor(key('k', { metaKey: true }))).toEqual({ action: 'palette' });
    expect(actionFor(key('K', { ctrlKey: true }))).toEqual({ action: 'palette' });
  });

  it('ignores other modified keys so system shortcuts keep working', () => {
    expect(actionFor(key('r', { metaKey: true }))).toBeNull();
    expect(actionFor(key('c', { ctrlKey: true }))).toBeNull();
    expect(actionFor(key('j', { altKey: true }))).toBeNull();
    expect(actionFor(key('3', { ctrlKey: true, code: 'Digit3' }))).toBeNull();
  });

  it('reads the feed number', () => {
    expect(actionFor(key('3', { code: 'Digit3' }))).toEqual({ action: 'focusFeed', digit: 3 });
    expect(actionFor(key('3', { code: 'Numpad3' }))).toEqual({ action: 'focusFeed', digit: 3 });
    expect(actionFor(key('0', { code: 'Digit0' }))).toEqual({ action: 'restart' });
  });

  it('reads the feed number with Shift from the physical key', () => {
    // US: Shift+3 types "#"; German: Shift+3 types "§".
    expect(actionFor(key('#', { code: 'Digit3', shiftKey: true }))).toEqual({
      action: 'listenFeed',
      digit: 3,
    });
    expect(actionFor(key('§', { code: 'Digit3', shiftKey: true }))).toEqual({
      action: 'listenFeed',
      digit: 3,
    });
  });

  it('takes digits typed with Shift (AZERTY) as plain feed numbers', () => {
    expect(actionFor(key('3', { code: 'Digit3', shiftKey: true }))).toEqual({
      action: 'focusFeed',
      digit: 3,
    });
  });
});

describe('the table', () => {
  /** Every key press a binding stands for, as a comparable string. */
  const presses = (binding: Binding): string[] => {
    if ('digits' in binding) return [`digits:${String(Boolean(binding.shift))}`];
    return [`${binding.key}:${String(Boolean(binding.shift))}:${String(Boolean(binding.mod))}`];
  };

  it('binds no key twice', () => {
    const all = SHORTCUTS.flatMap((shortcut) => shortcut.bindings.flatMap(presses));
    expect(new Set(all).size).toBe(all.length);
  });

  it('reaches every shortcut through its own bindings', () => {
    for (const shortcut of SHORTCUTS) {
      for (const binding of shortcut.bindings) {
        const input =
          'digits' in binding
            ? key(binding.shift ? '!' : '1', { code: 'Digit1', shiftKey: Boolean(binding.shift) })
            : key(binding.key, { shiftKey: Boolean(binding.shift), ctrlKey: Boolean(binding.mod) });
        expect(actionFor(input)?.action).toBe(shortcut.action);
      }
    }
  });
});

describe('labels', () => {
  it('names the keys to press', () => {
    expect(bindingKeys({ key: 'j', shift: true }, '⌘')).toEqual(['Shift', 'J']);
    expect(bindingKeys({ key: 'k', mod: true }, '⌘')).toEqual(['⌘', 'K']);
    expect(bindingKeys({ key: ' ' }, 'Ctrl')).toEqual(['Space']);
    expect(bindingKeys({ digits: true, shift: true }, 'Ctrl')).toEqual(['Shift', '1–9']);
    expect(shortcutHint('repeat')).toBe('Shift R');
    expect(shortcutHint('next')).toBe('J');
  });

  it('puts shortcuts that share a label on one line of the help', () => {
    const seek = helpLines('playback').find((line) => line.label === 'shortcuts.seek');
    expect(seek?.bindings).toEqual([{ key: ',' }, { key: '.' }]);
    const labels = helpLines('playback').map((line) => line.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('isEditable', () => {
  it('protects text fields but not buttons', () => {
    const input = document.createElement('input');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const button = document.createElement('button');
    const slider = document.createElement('div');
    slider.setAttribute('role', 'slider');
    const radio = document.createElement('div');
    radio.setAttribute('role', 'menuitemradio');
    expect(isEditable(input)).toBe(true);
    expect(isEditable(checkbox)).toBe(false);
    expect(isEditable(button)).toBe(false);
    expect(isEditable(slider)).toBe(true);
    expect(isEditable(radio)).toBe(true);
  });
});
