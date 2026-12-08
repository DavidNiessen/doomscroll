import { describe, expect, it } from 'vitest';

import { actionFor, isEditable } from './shortcuts';

const key = (value: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: value,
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

  it('opens the palette with the platform modifier', () => {
    expect(actionFor(key('k', { metaKey: true }))).toEqual({ action: 'palette' });
    expect(actionFor(key('K', { ctrlKey: true }))).toEqual({ action: 'palette' });
  });

  it('ignores other modified keys so system shortcuts keep working', () => {
    expect(actionFor(key('r', { metaKey: true }))).toBeNull();
    expect(actionFor(key('j', { altKey: true }))).toBeNull();
  });

  it('reads the feed number', () => {
    expect(actionFor(key('3'))).toEqual({ action: 'focusFeed', digit: 3 });
    expect(actionFor(key('0'))).toBeNull();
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
    expect(isEditable(input)).toBe(true);
    expect(isEditable(checkbox)).toBe(false);
    expect(isEditable(button)).toBe(false);
    expect(isEditable(slider)).toBe(true);
  });
});
