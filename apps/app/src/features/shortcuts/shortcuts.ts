/**
 * Keyboard shortcuts. One table holds every default key binding; the keys
 * the user changed are laid over it (see `keymap.ts`). The key handler
 * matches against the result, and the help, the tooltips and the settings
 * show it, so they cannot disagree. The docs list the defaults.
 */
import type { en } from '@/locales/en';

/** A shortcut description in the `shortcuts` section of the strings. */
type Label = `shortcuts.${Exclude<keyof typeof en.shortcuts, 'title' | 'groups'>}`;

export type ShortcutAction =
  // Videos
  | 'next'
  | 'previous'
  | 'nextAll'
  | 'previousAll'
  | 'save'
  | 'open'
  | 'copyLink'
  // Feeds and sound
  | 'focusFeed'
  | 'listenFeed'
  | 'leftFeed'
  | 'rightFeed'
  | 'lockSound'
  | 'spotlight'
  | 'expand'
  | 'collapse'
  | 'moveFeedLeft'
  | 'moveFeedRight'
  | 'refresh'
  // Playback
  | 'playPause'
  | 'pauseAll'
  | 'mute'
  | 'volumeDown'
  | 'volumeUp'
  | 'seekBack'
  | 'seekForward'
  | 'restart'
  | 'slower'
  | 'faster'
  | 'repeat'
  // App
  | 'palette'
  | 'help';

/**
 * A key, as `KeyboardEvent.key` names it (letters in lower case), with the
 * modifiers it needs. `mod` is ⌘ on Apple platforms and Ctrl elsewhere.
 *
 * Shift counts for letters and named keys (arrows, Space, Home). For
 * symbols and digits it does not: whether `?`, `<` or `+` needs Shift
 * depends on the keyboard layout, and `KeyboardEvent.key` already tells
 * them apart.
 */
export interface KeyBinding {
  key: string;
  shift?: boolean;
  mod?: boolean;
  /** A second key for the same thing on some layouts, left out of the help. */
  alias?: boolean;
}

/** The digits 1–9, which pick a feed by its position. */
export interface DigitBinding {
  digits: true;
  shift?: boolean;
}

export type Binding = KeyBinding | DigitBinding;

export type ShortcutGroup = 'videos' | 'feeds' | 'playback' | 'app';

export interface Shortcut {
  action: ShortcutAction;
  group: ShortcutGroup;
  bindings: readonly Binding[];
  /** Shortcuts with the same label share one line in the help (back / forward). */
  label: Label;
  /** The action's own name where it shares its label, for the settings. */
  name?: `keymap.actions.${keyof typeof en.keymap.actions}`;
}

/** Every shortcut with the keys that trigger it. */
export type Keymap = readonly Shortcut[];

const key = (name: string, modifiers: Omit<KeyBinding, 'key'> = {}): KeyBinding => ({
  key: name,
  ...modifiers,
});
const shift = (name: string): KeyBinding => ({ key: name, shift: true });

/** The keys every shortcut has until the user changes them. */
export const DEFAULT_SHORTCUTS: Keymap = [
  // Videos
  {
    action: 'next',
    group: 'videos',
    bindings: [key('s'), key('ArrowDown')],
    label: 'shortcuts.next',
  },
  {
    action: 'previous',
    group: 'videos',
    bindings: [key('w'), key('ArrowUp')],
    label: 'shortcuts.previous',
  },
  {
    action: 'nextAll',
    group: 'videos',
    bindings: [shift('s'), shift('ArrowDown')],
    label: 'shortcuts.nextAll',
  },
  {
    action: 'previousAll',
    group: 'videos',
    bindings: [shift('w'), shift('ArrowUp')],
    label: 'shortcuts.previousAll',
  },
  { action: 'save', group: 'videos', bindings: [key('b')], label: 'shortcuts.save' },
  { action: 'open', group: 'videos', bindings: [key('o')], label: 'shortcuts.open' },
  { action: 'copyLink', group: 'videos', bindings: [key('c')], label: 'shortcuts.copyLink' },

  // Feeds and sound
  {
    action: 'focusFeed',
    group: 'feeds',
    bindings: [{ digits: true }],
    label: 'shortcuts.focusFeed',
  },
  {
    action: 'listenFeed',
    group: 'feeds',
    bindings: [{ digits: true, shift: true }],
    label: 'shortcuts.listenFeed',
  },
  {
    action: 'leftFeed',
    group: 'feeds',
    bindings: [key('a'), key('ArrowLeft')],
    label: 'shortcuts.leftFeed',
  },
  {
    action: 'rightFeed',
    group: 'feeds',
    bindings: [key('d'), key('ArrowRight')],
    label: 'shortcuts.rightFeed',
  },
  { action: 'lockSound', group: 'feeds', bindings: [key('x')], label: 'shortcuts.lockSound' },
  { action: 'spotlight', group: 'feeds', bindings: [key('p')], label: 'shortcuts.spotlight' },
  { action: 'expand', group: 'feeds', bindings: [key('f')], label: 'shortcuts.expand' },
  { action: 'collapse', group: 'feeds', bindings: [key('Escape')], label: 'shortcuts.collapse' },
  {
    action: 'moveFeedLeft',
    group: 'feeds',
    bindings: [shift('a'), shift('ArrowLeft')],
    label: 'shortcuts.moveFeed',
    name: 'keymap.actions.moveFeedLeft',
  },
  {
    action: 'moveFeedRight',
    group: 'feeds',
    bindings: [shift('d'), shift('ArrowRight')],
    label: 'shortcuts.moveFeed',
    name: 'keymap.actions.moveFeedRight',
  },
  { action: 'refresh', group: 'feeds', bindings: [key('r')], label: 'shortcuts.refresh' },

  // Playback
  { action: 'playPause', group: 'playback', bindings: [key(' ')], label: 'shortcuts.playPause' },
  { action: 'pauseAll', group: 'playback', bindings: [shift(' ')], label: 'shortcuts.pauseAll' },
  { action: 'mute', group: 'playback', bindings: [key('m')], label: 'shortcuts.mute' },
  {
    action: 'volumeDown',
    group: 'playback',
    bindings: [key('-')],
    label: 'shortcuts.volume',
    name: 'keymap.actions.volumeDown',
  },
  {
    action: 'volumeUp',
    group: 'playback',
    bindings: [key('+'), key('=', { alias: true })],
    label: 'shortcuts.volume',
    name: 'keymap.actions.volumeUp',
  },
  {
    action: 'seekBack',
    group: 'playback',
    bindings: [key(',')],
    label: 'shortcuts.seek',
    name: 'keymap.actions.seekBack',
  },
  {
    action: 'seekForward',
    group: 'playback',
    bindings: [key('.')],
    label: 'shortcuts.seek',
    name: 'keymap.actions.seekForward',
  },
  {
    action: 'restart',
    group: 'playback',
    bindings: [key('0'), key('Home')],
    label: 'shortcuts.restart',
  },
  {
    action: 'slower',
    group: 'playback',
    bindings: [key('<')],
    label: 'shortcuts.speed',
    name: 'keymap.actions.slower',
  },
  {
    action: 'faster',
    group: 'playback',
    bindings: [key('>')],
    label: 'shortcuts.speed',
    name: 'keymap.actions.faster',
  },
  { action: 'repeat', group: 'playback', bindings: [shift('r')], label: 'shortcuts.repeat' },

  // App
  {
    action: 'palette',
    group: 'app',
    bindings: [key('k', { mod: true })],
    label: 'shortcuts.palette',
  },
  { action: 'help', group: 'app', bindings: [key('?')], label: 'shortcuts.help' },
];

/** The keyboard event fields the matching reads. */
export type KeyInput = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>;

export function isDigitBinding(binding: Binding): binding is DigitBinding {
  return 'digits' in binding;
}

/** Whether Shift is part of the binding (see {@link KeyBinding}). */
export function shiftCounts(name: string): boolean {
  return name.length > 1 || name === ' ' || /^[a-z]$/.test(name);
}

/** The feed number (1–9) the event picks for a digit binding, if it matches. */
function matchDigit(binding: DigitBinding, event: KeyInput): number | null {
  if (binding.shift) {
    // With Shift, `key` is a symbol that depends on the layout, so the
    // physical key decides. Layouts that type digits with Shift (AZERTY)
    // give a digit here: that is the unshifted binding.
    const physical = /^Digit([1-9])$/.exec(event.code);
    return event.shiftKey && physical && !/^\d$/.test(event.key) ? Number(physical[1]) : null;
  }
  return /^[1-9]$/.test(event.key) ? Number(event.key) : null;
}

function matchKey(binding: KeyBinding, event: KeyInput): boolean {
  const name = binding.key;
  const pressed = name.length === 1 ? event.key.toLowerCase() : event.key;
  if (pressed !== name) return false;
  return !shiftCounts(name) || event.shiftKey === Boolean(binding.shift);
}

/** Whether a key press, without ⌘ or Ctrl, picks a feed by its number. */
export function picksFeed(event: KeyInput): boolean {
  if (event.metaKey || event.ctrlKey) return false;
  return (
    matchDigit({ digits: true }, event) !== null ||
    matchDigit({ digits: true, shift: true }, event) !== null
  );
}

/** What a key press means, if anything. `digit` is set for the feed number shortcuts. */
export function actionFor(
  event: KeyInput,
  keymap: Keymap,
): { action: ShortcutAction; digit?: number } | null {
  if (event.altKey) return null;
  const mod = event.metaKey || event.ctrlKey;
  for (const shortcut of keymap) {
    for (const binding of shortcut.bindings) {
      if (isDigitBinding(binding)) {
        if (mod) continue;
        const digit = matchDigit(binding, event);
        if (digit !== null) return { action: shortcut.action, digit };
      } else if (Boolean(binding.mod) === mod && matchKey(binding, event)) {
        return { action: shortcut.action };
      }
    }
  }
  return null;
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  ' ': 'Space',
  ArrowDown: '↓',
  ArrowUp: '↑',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};

/** A key's label: letters in upper case, named keys by their usual name. */
function keyLabel(name: string): string {
  return KEY_LABELS[name] ?? (name.length === 1 ? name.toUpperCase() : name);
}

/**
 * The keys to press for a binding, one label per key: `['Shift', 'S']`.
 * `modKey` is the platform's label for `mod` (⌘ or Ctrl).
 */
export function bindingKeys(binding: Binding, modKey: string): string[] {
  const keys: string[] = [];
  if (!isDigitBinding(binding) && binding.mod) keys.push(modKey);
  if (binding.shift) keys.push('Shift');
  if (isDigitBinding(binding)) keys.push('1–9');
  else keys.push(keyLabel(binding.key));
  return keys;
}

/** The first binding of `action`, as a tooltip shows it: "Shift R". Empty without a key. */
export function shortcutHint(action: ShortcutAction, modKey: string, keymap: Keymap): string {
  const binding = keymap.find((shortcut) => shortcut.action === action)?.bindings[0];
  return binding ? bindingKeys(binding, modKey).join(' ') : '';
}

/** One line of the help: a label and every binding of the shortcuts that share it. */
export interface HelpLine {
  label: Label;
  bindings: readonly Binding[];
}

/** The help's lines for a group, in table order, shortcuts with one label merged. */
export function helpLines(group: ShortcutGroup, keymap: Keymap): HelpLine[] {
  const lines: HelpLine[] = [];
  for (const shortcut of keymap) {
    if (shortcut.group !== group) continue;
    const shown = shortcut.bindings.filter((binding) => !('alias' in binding && binding.alias));
    const line = lines.find((candidate) => candidate.label === shortcut.label);
    if (line) line.bindings = [...line.bindings, ...shown];
    else lines.push({ label: shortcut.label, bindings: shown });
  }
  return lines;
}

/** Typing in a field or using a widget's own keys must not trigger shortcuts. */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'range'].includes(type);
  }
  // Sliders and menus handle their own arrow keys.
  const role = target.getAttribute('role');
  return (
    role === 'slider' ||
    role === 'menuitem' ||
    role === 'menuitemradio' ||
    role === 'menuitemcheckbox' ||
    role === 'option' ||
    role === 'combobox'
  );
}
