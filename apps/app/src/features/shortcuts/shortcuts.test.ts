import { describe, expect, it } from 'vitest';

import {
  actionFor as match,
  type Binding,
  bindingKeys,
  DEFAULT_SHORTCUTS,
  helpLines,
  isEditable,
  type KeyInput,
  picksFeed,
  shortcutHint,
} from './shortcuts';

/** What a key press means with the default keys. */
const actionFor = (input: KeyInput) => match(input, DEFAULT_SHORTCUTS);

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
  it('maps WASD and the arrows to the same actions', () => {
    expect(actionFor(key('s'))).toEqual({ action: 'next' });
    expect(actionFor(key('ArrowDown'))).toEqual({ action: 'next' });
    expect(actionFor(key('w'))).toEqual({ action: 'previous' });
    expect(actionFor(key('ArrowUp'))).toEqual({ action: 'previous' });
    expect(actionFor(key('a'))).toEqual({ action: 'leftFeed' });
    expect(actionFor(key('ArrowLeft'))).toEqual({ action: 'leftFeed' });
    expect(actionFor(key('d'))).toEqual({ action: 'rightFeed' });
    expect(actionFor(key('ArrowRight'))).toEqual({ action: 'rightFeed' });
  });

  it('moves saving and the sound lock off WASD', () => {
    expect(actionFor(key('b'))).toEqual({ action: 'save' });
    expect(actionFor(key('x'))).toEqual({ action: 'lockSound' });
  });

  it('reads letters whatever Caps Lock says', () => {
    expect(actionFor(key('S'))).toEqual({ action: 'next' });
  });

  it('tells letters with Shift apart', () => {
    expect(actionFor(key('S', { shiftKey: true }))).toEqual({ action: 'nextAll' });
    expect(actionFor(key('ArrowDown', { shiftKey: true }))).toEqual({ action: 'nextAll' });
    expect(actionFor(key('A', { shiftKey: true }))).toEqual({ action: 'moveFeedLeft' });
    expect(actionFor(key('D', { shiftKey: true }))).toEqual({ action: 'moveFeedRight' });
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
    expect(actionFor(key('s', { altKey: true }))).toBeNull();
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

describe('picksFeed', () => {
  it('knows the keys that pick a feed by its number', () => {
    expect(picksFeed(key('3', { code: 'Digit3' }))).toBe(true);
    expect(picksFeed(key('#', { code: 'Digit3', shiftKey: true }))).toBe(true);
    expect(picksFeed(key('0', { code: 'Digit0' }))).toBe(false);
    expect(picksFeed(key('3', { code: 'Digit3', ctrlKey: true }))).toBe(false);
    // The digit row of AZERTY types symbols without Shift.
    expect(picksFeed(key('&', { code: 'Digit1' }))).toBe(false);
  });
});

describe('the table', () => {
  /** Every key press a binding stands for, as a comparable string. */
  const presses = (binding: Binding): string[] => {
    if ('digits' in binding) return [`digits:${String(Boolean(binding.shift))}`];
    return [`${binding.key}:${String(Boolean(binding.shift))}:${String(Boolean(binding.mod))}`];
  };

  it('binds no key twice', () => {
    const all = DEFAULT_SHORTCUTS.flatMap((shortcut) => shortcut.bindings.flatMap(presses));
    expect(new Set(all).size).toBe(all.length);
  });

  it('reaches every shortcut through its own bindings', () => {
    for (const shortcut of DEFAULT_SHORTCUTS) {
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
    expect(bindingKeys({ key: 's', shift: true }, '⌘')).toEqual(['Shift', 'S']);
    expect(bindingKeys({ key: 'k', mod: true }, '⌘')).toEqual(['⌘', 'K']);
    expect(bindingKeys({ key: ' ' }, 'Ctrl')).toEqual(['Space']);
    expect(bindingKeys({ digits: true, shift: true }, 'Ctrl')).toEqual(['Shift', '1–9']);
    expect(bindingKeys({ key: 'PageDown' }, 'Ctrl')).toEqual(['Page Down']);
    expect(bindingKeys({ key: 'Enter' }, 'Ctrl')).toEqual(['Enter']);
    expect(shortcutHint('repeat', 'Ctrl', DEFAULT_SHORTCUTS)).toBe('Shift R');
    expect(shortcutHint('next', 'Ctrl', DEFAULT_SHORTCUTS)).toBe('S');
  });

  it('puts shortcuts that share a label on one line of the help', () => {
    const seek = helpLines('playback', DEFAULT_SHORTCUTS).find(
      (line) => line.label === 'shortcuts.seek',
    );
    expect(seek?.bindings).toEqual([{ key: ',' }, { key: '.' }]);
    const labels = helpLines('playback', DEFAULT_SHORTCUTS).map((line) => line.label);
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
