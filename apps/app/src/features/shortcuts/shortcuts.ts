/**
 * Keyboard shortcuts. One table drives both the key handling and the help
 * dialog, so they cannot disagree.
 */
import type { en } from '@/locales/en';

/** A shortcut description in the `shortcuts` section of the strings. */
type Label = `shortcuts.${Exclude<keyof typeof en.shortcuts, 'title' | 'groups'>}`;

export type ShortcutAction =
  | 'next'
  | 'previous'
  | 'leftFeed'
  | 'rightFeed'
  | 'focusFeed'
  | 'playPause'
  | 'mute'
  | 'save'
  | 'open'
  | 'fullscreen'
  | 'exitFocus'
  | 'refresh'
  | 'seekBack'
  | 'seekForward'
  | 'palette'
  | 'help';

export interface Shortcut {
  action: ShortcutAction;
  group: 'playback' | 'navigation' | 'app';
  /** Key labels shown in the help; `mod` is ⌘ or Ctrl. */
  keys: readonly string[];
  label: Label;
  /** Hidden from the help when another entry already describes it. */
  hidden?: boolean;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { action: 'next', group: 'navigation', keys: ['J', '↓'], label: 'shortcuts.next' },
  { action: 'previous', group: 'navigation', keys: ['K', '↑'], label: 'shortcuts.previous' },
  { action: 'leftFeed', group: 'navigation', keys: ['H', '←'], label: 'shortcuts.leftFeed' },
  { action: 'rightFeed', group: 'navigation', keys: ['L', '→'], label: 'shortcuts.rightFeed' },
  { action: 'focusFeed', group: 'navigation', keys: ['1–9'], label: 'shortcuts.focusFeed' },
  { action: 'fullscreen', group: 'navigation', keys: ['F'], label: 'shortcuts.fullscreen' },
  { action: 'exitFocus', group: 'navigation', keys: ['Esc'], label: 'shortcuts.exitFocus' },
  { action: 'playPause', group: 'playback', keys: ['Space'], label: 'shortcuts.playPause' },
  { action: 'mute', group: 'playback', keys: ['M'], label: 'shortcuts.mute' },
  { action: 'seekBack', group: 'playback', keys: [',', '.'], label: 'shortcuts.seek' },
  { action: 'seekForward', group: 'playback', keys: ['.'], label: 'shortcuts.seek', hidden: true },
  { action: 'save', group: 'playback', keys: ['S'], label: 'shortcuts.save' },
  { action: 'open', group: 'playback', keys: ['O'], label: 'shortcuts.open' },
  { action: 'refresh', group: 'playback', keys: ['R'], label: 'shortcuts.refresh' },
  { action: 'palette', group: 'app', keys: ['mod', 'K'], label: 'shortcuts.palette' },
  { action: 'help', group: 'app', keys: ['?'], label: 'shortcuts.help' },
];

/** What a key press means, if anything. `digit` is set for 1–9. */
export function actionFor(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): { action: ShortcutAction; digit?: number } | null {
  const mod = event.metaKey || event.ctrlKey;
  if (mod && !event.altKey && event.key.toLowerCase() === 'k') return { action: 'palette' };
  if (mod || event.altKey) return null;
  switch (event.key) {
    case 'j':
    case 'J':
    case 'ArrowDown':
      return { action: 'next' };
    case 'k':
    case 'K':
    case 'ArrowUp':
      return { action: 'previous' };
    case 'h':
    case 'H':
    case 'ArrowLeft':
      return { action: 'leftFeed' };
    case 'l':
    case 'L':
    case 'ArrowRight':
      return { action: 'rightFeed' };
    case ' ':
      return { action: 'playPause' };
    case 'm':
    case 'M':
      return { action: 'mute' };
    case 's':
    case 'S':
      return { action: 'save' };
    case 'o':
    case 'O':
      return { action: 'open' };
    case 'f':
    case 'F':
      return { action: 'fullscreen' };
    case 'Escape':
      return { action: 'exitFocus' };
    case 'r':
    case 'R':
      return { action: 'refresh' };
    case ',':
      return { action: 'seekBack' };
    case '.':
      return { action: 'seekForward' };
    case '?':
      return { action: 'help' };
    default:
      if (/^[1-9]$/.test(event.key)) return { action: 'focusFeed', digit: Number(event.key) };
      return null;
  }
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
  return role === 'slider' || role === 'menuitem' || role === 'option' || role === 'combobox';
}
