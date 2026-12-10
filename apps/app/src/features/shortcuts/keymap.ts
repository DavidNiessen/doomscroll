/**
 * The keys the user changed, laid over the default shortcuts.
 *
 * Settings store only the actions the user changed, each with its whole
 * list of keys. Every other action keeps following the defaults, so a later
 * version can change a default for everyone who never touched it.
 */
import type { KeyBinding as StoredBinding } from '@/lib/bindings/KeyBinding';
import type { ShortcutSettings } from '@/lib/bindings/ShortcutSettings';

import {
  DEFAULT_SHORTCUTS,
  isDigitBinding,
  type KeyBinding,
  type KeyInput,
  type Keymap,
  picksFeed,
  shiftCounts,
  type Shortcut,
  type ShortcutAction,
} from './shortcuts';

/** The changed actions and their keys, as the settings store them. */
export type CustomBindings = ShortcutSettings['bindings'];

/** Why a key cannot be a shortcut. */
export type Rejection = 'tab' | 'digit' | 'alt';

/**
 * Whether the user can change an action's keys. The feed numbers cannot be
 * changed: they are nine keys, and Shift with them works by the physical key.
 */
export function isConfigurable(shortcut: Shortcut): boolean {
  return !shortcut.bindings.some(isDigitBinding);
}

/** The shortcuts the user can change, in table order. */
export const CONFIGURABLE: Keymap = DEFAULT_SHORTCUTS.filter(isConfigurable);

function defaultsOf(action: ShortcutAction): Shortcut | undefined {
  return DEFAULT_SHORTCUTS.find((shortcut) => shortcut.action === action);
}

/**
 * A binding in its one spelling: letters in lower case, and Shift only
 * where it counts (see {@link KeyBinding}).
 */
export function normalize(binding: KeyBinding): KeyBinding {
  const key = binding.key.length === 1 ? binding.key.toLowerCase() : binding.key;
  return {
    key,
    ...(binding.shift && shiftCounts(key) ? { shift: true } : {}),
    ...(binding.mod ? { mod: true } : {}),
  };
}

/** Whether two bindings are pressed the same way. */
export function sameKeys(a: KeyBinding, b: KeyBinding): boolean {
  const left = normalize(a);
  const right = normalize(b);
  return (
    left.key === right.key &&
    Boolean(left.shift) === Boolean(right.shift) &&
    Boolean(left.mod) === Boolean(right.mod)
  );
}

/** Why a binding cannot be a shortcut, or null when it can. */
export function rejectionFor(binding: KeyBinding): Rejection | null {
  // Tab moves between controls; taking it would trap keyboard users.
  if (binding.key === 'Tab') return 'tab';
  if (!binding.mod && /^[1-9]$/.test(binding.key)) return 'digit';
  return null;
}

/** A stored binding as the table spells it, or null when it is unusable. */
function fromStored(stored: unknown): KeyBinding | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { key, shift, mod } = stored as Partial<StoredBinding>;
  if (typeof key !== 'string' || key === '') return null;
  const binding = normalize({ key, shift: shift === true, mod: mod === true });
  return rejectionFor(binding) ? null : binding;
}

function toStored(binding: KeyBinding): StoredBinding {
  const { key, shift, mod } = normalize(binding);
  return { key, shift: Boolean(shift), mod: Boolean(mod) };
}

/** The keys the user gave an action, or undefined when it keeps its defaults. */
function customOf(custom: CustomBindings, action: ShortcutAction): KeyBinding[] | undefined {
  if (!Object.hasOwn(custom, action)) return undefined;
  const stored: unknown = custom[action];
  if (!Array.isArray(stored)) return undefined;
  const bindings: KeyBinding[] = [];
  for (const each of stored) {
    const binding = fromStored(each);
    if (binding && !bindings.some((other) => sameKeys(other, binding))) bindings.push(binding);
  }
  return bindings;
}

/**
 * The shortcuts with the user's keys. A key the user gave one action is
 * taken from every other action that has it by default, and when two
 * changed actions share a key, the one first in the table keeps it.
 */
export function resolveKeymap(custom: CustomBindings): Keymap {
  const taken: KeyBinding[] = [];
  const changed = new Map<ShortcutAction, KeyBinding[]>();
  for (const shortcut of CONFIGURABLE) {
    const bindings = customOf(custom, shortcut.action);
    if (!bindings) continue;
    const own = bindings.filter((binding) => !taken.some((other) => sameKeys(other, binding)));
    taken.push(...own);
    changed.set(shortcut.action, own);
  }
  return DEFAULT_SHORTCUTS.map((shortcut) => {
    const own = changed.get(shortcut.action);
    if (own) return { ...shortcut, bindings: own };
    if (taken.length === 0) return shortcut;
    const bindings = shortcut.bindings.filter(
      (binding) => isDigitBinding(binding) || !taken.some((other) => sameKeys(other, binding)),
    );
    return bindings.length === shortcut.bindings.length ? shortcut : { ...shortcut, bindings };
  });
}

/** Whether the user changed an action's keys. */
export function isCustomized(custom: CustomBindings, action: ShortcutAction): boolean {
  return customOf(custom, action) !== undefined;
}

/** The keys of an action, without the feed numbers. */
export function keysOf(keymap: Keymap, action: ShortcutAction): KeyBinding[] {
  const shortcut = keymap.find((each) => each.action === action);
  return (shortcut?.bindings ?? []).filter(
    (binding): binding is KeyBinding => !isDigitBinding(binding),
  );
}

/** The shortcut that a binding triggers, other than `except`. */
export function holderOf(
  keymap: Keymap,
  binding: KeyBinding,
  except?: ShortcutAction,
): Shortcut | undefined {
  return keymap.find(
    (shortcut) =>
      shortcut.action !== except &&
      shortcut.bindings.some((each) => !isDigitBinding(each) && sameKeys(each, binding)),
  );
}

function sameList(a: readonly KeyBinding[], b: readonly KeyBinding[]): boolean {
  return (
    a.length === b.length &&
    a.every((binding, index) => {
      const other = b[index];
      return other !== undefined && sameKeys(binding, other);
    })
  );
}

/** The custom keys without an action's entry. */
function without(custom: CustomBindings, action: ShortcutAction): CustomBindings {
  return Object.fromEntries(Object.entries(custom).filter(([name]) => name !== action));
}

/**
 * Gives an action exactly these keys. Keys equal to the defaults are not
 * stored, so the action follows the defaults again.
 */
export function setKeys(
  custom: CustomBindings,
  action: ShortcutAction,
  bindings: readonly KeyBinding[],
): CustomBindings {
  const defaults = defaultsOf(action);
  const own = bindings.map(normalize);
  if (defaults && sameList(own, keysOf([defaults], action))) return without(custom, action);
  return { ...custom, [action]: own.map(toStored) };
}

/** Adds a key to an action, and takes it from the action that had it. */
export function addKey(
  custom: CustomBindings,
  keymap: Keymap,
  action: ShortcutAction,
  binding: KeyBinding,
): CustomBindings {
  let next = custom;
  const holder = holderOf(keymap, binding, action);
  if (holder) {
    const kept = keysOf(keymap, holder.action).filter((each) => !sameKeys(each, binding));
    next = setKeys(next, holder.action, kept);
  }
  const own = keysOf(keymap, action);
  if (own.some((each) => sameKeys(each, binding))) return next;
  return setKeys(next, action, [...own, binding]);
}

/** Takes a key from an action. */
export function removeKey(
  custom: CustomBindings,
  keymap: Keymap,
  action: ShortcutAction,
  binding: KeyBinding,
): CustomBindings {
  const kept = keysOf(keymap, action).filter((each) => !sameKeys(each, binding));
  return setKeys(custom, action, kept);
}

/** Gives an action its default keys back. */
export function resetKeys(custom: CustomBindings, action: ShortcutAction): CustomBindings {
  return without(custom, action);
}

/** Keys that only modify others, and keys that are not done being typed. */
const NOT_A_KEY: ReadonlySet<string> = new Set([
  'Shift',
  'Control',
  'Meta',
  'Alt',
  'AltGraph',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'Fn',
  'FnLock',
  'Hyper',
  'Super',
  'OS',
  'Dead',
  'Process',
  'Unidentified',
]);

/** What pressing a key while recording a shortcut gives. */
export type Recorded = { binding: KeyBinding } | { rejected: Rejection };

/**
 * The binding a key press records, a reason it cannot be one, or null for
 * a key that is only part of one (a modifier on its own, a dead key).
 */
export function recordKey(event: KeyInput): Recorded | null {
  if (NOT_A_KEY.has(event.key)) return null;
  // Alt (Option on a Mac) types characters on many layouts.
  if (event.altKey) return { rejected: 'alt' };
  if (picksFeed(event)) return { rejected: 'digit' };
  const binding = normalize({
    key: event.key,
    shift: event.shiftKey,
    mod: event.metaKey || event.ctrlKey,
  });
  const rejected = rejectionFor(binding);
  return rejected ? { rejected } : { binding };
}
