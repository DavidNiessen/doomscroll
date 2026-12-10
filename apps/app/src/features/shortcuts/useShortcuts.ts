import { useEffect, useRef } from 'react';

import { columns } from '@/features/feed/columns';
import { formatRate, SEEK_SECONDS, VOLUME_STEP } from '@/features/player/playback';
import { VIEWER_ID } from '@/features/viewer/id';
import { i18n } from '@/lib/i18n';
import { useOsd } from '@/stores/osd';
import { audioFeedId, usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';

import { actionFor, isEditable, type ShortcutAction } from './shortcuts';
import { useKeymap } from './useKeymap';

/** Feed ids on screen, left to right. */
function feedOrder(): string[] {
  return [...document.querySelectorAll<HTMLElement>('section[data-feed-id]')]
    .map((element) => element.dataset.feedId ?? '')
    .filter(Boolean);
}

function focusFeed(id: string | undefined): void {
  if (!id) return;
  usePlayer.getState().focus(id);
  columns.get(id)?.reveal();
}

/** Commands about the feeds of a board; the viewer, open over them, ignores them. */
const BOARD_ONLY: ReadonlySet<ShortcutAction> = new Set([
  'focusFeed',
  'listenFeed',
  'leftFeed',
  'rightFeed',
  'lockSound',
  'spotlight',
  'expand',
  'collapse',
  'moveFeedLeft',
  'moveFeedRight',
  'refresh',
]);

/** Runs a shortcut; returns false when it does not apply, so the key keeps its usual meaning. */
function run(action: ShortcutAction, digit: number | undefined): boolean {
  const ui = useUi.getState();
  const player = usePlayer.getState();
  const osd = useOsd.getState();
  const focused = player.focusedFeedId;
  const column = columns.get(focused);
  const inViewer = focused === VIEWER_ID;
  if (inViewer && BOARD_ONLY.has(action)) return false;
  const order = feedOrder();
  const position = focused ? order.indexOf(focused) : -1;
  /** Every feed a command for all of them reaches: the viewer alone while it is open. */
  const everyColumn = () => (inViewer ? [column] : order.map((id) => columns.get(id)));

  switch (action) {
    case 'next':
      column?.next();
      return true;
    case 'previous':
      column?.previous();
      return true;
    case 'nextAll':
      for (const each of everyColumn()) each?.next();
      return true;
    case 'previousAll':
      for (const each of everyColumn()) each?.previous();
      return true;
    case 'save':
      column?.toggleSave();
      return true;
    case 'open':
      column?.openOriginal();
      return true;
    case 'copyLink':
      column?.copyLink();
      return true;

    case 'focusFeed':
      focusFeed(order[(digit ?? 1) - 1]);
      return true;
    case 'listenFeed': {
      const id = order[(digit ?? 1) - 1];
      if (!id) return true;
      player.listen(id);
      columns.get(id)?.reveal();
      osd.show({ target: id, icon: 'listen', text: 'listening' });
      return true;
    }
    case 'leftFeed':
      focusFeed(order[Math.max(0, position - 1)]);
      return true;
    case 'rightFeed':
      focusFeed(order[Math.min(order.length - 1, position + 1)]);
      return true;
    case 'lockSound': {
      if (!focused) return true;
      player.toggleAudioLock();
      const locked = usePlayer.getState().audioLockId === focused;
      osd.show({
        target: focused,
        icon: locked ? 'lock' : 'unlock',
        text: locked ? 'soundLocked' : 'soundFollows',
      });
      return true;
    }
    case 'spotlight': {
      player.toggleSpotlight();
      if (focused) {
        const on = usePlayer.getState().spotlight;
        osd.show({ target: focused, icon: 'spotlight', text: on ? 'spotlightOn' : 'spotlightOff' });
      }
      return true;
    }
    case 'expand':
      // Only feeds on a board can take the whole board.
      if (focused && order.includes(focused)) {
        ui.setSolo(ui.soloFeedId === focused ? null : focused);
      }
      return true;
    case 'collapse':
      if (!ui.soloFeedId) return false;
      ui.setSolo(null);
      return true;
    case 'moveFeedLeft':
      column?.move?.(-1);
      return true;
    case 'moveFeedRight':
      column?.move?.(1);
      return true;
    case 'refresh':
      column?.refresh();
      return true;

    case 'playPause':
      if (column) column.togglePause();
      else player.togglePaused();
      return true;
    case 'pauseAll': {
      player.togglePaused();
      if (focused) {
        const paused = usePlayer.getState().paused;
        osd.show({
          target: focused,
          icon: paused ? 'pause' : 'play',
          text: paused ? 'allPaused' : 'allPlaying',
        });
      }
      return true;
    }
    case 'mute': {
      player.toggleMuted();
      const target = audioFeedId(player);
      if (target) {
        const muted = usePlayer.getState().muted;
        osd.show({ target, icon: muted ? 'muted' : 'volume', text: muted ? 'muted' : 'unmuted' });
      }
      return true;
    }
    case 'volumeDown':
    case 'volumeUp': {
      player.stepVolume(action === 'volumeUp' ? VOLUME_STEP : -VOLUME_STEP);
      const target = audioFeedId(player);
      if (target) {
        const value = Math.round(usePlayer.getState().volume * 100);
        osd.show({
          target,
          icon: value === 0 ? 'muted' : 'volume',
          text: 'volume',
          values: { value },
        });
      }
      return true;
    }
    case 'seekBack':
      column?.seekBy(-SEEK_SECONDS);
      return true;
    case 'seekForward':
      column?.seekBy(SEEK_SECONDS);
      return true;
    case 'restart':
      column?.restart();
      return true;
    case 'slower':
    case 'faster': {
      if (!column || !focused) return true;
      const rate = column.stepRate(action === 'faster' ? 1 : -1);
      osd.show({
        target: focused,
        icon: 'speed',
        text: 'speed',
        values: { rate: formatRate(rate, i18n.language) },
      });
      return true;
    }
    case 'repeat': {
      if (!column || !focused) return true;
      const on = column.toggleLoop();
      osd.show({ target: focused, icon: 'repeat', text: on ? 'repeatOn' : 'repeatOff' });
      return true;
    }

    case 'palette':
      ui.openDialog({ kind: 'palette' });
      return true;
    case 'help':
      ui.openDialog({ kind: 'shortcuts' });
      return true;
  }
}

/** Global keyboard shortcuts, with the user's keys; mount once in the shell. */
export function useShortcuts(): void {
  const keymap = useKeymap();
  // Read at each key press, so changed keys apply without listening anew.
  const current = useRef(keymap);
  useEffect(() => {
    current.current = keymap;
  }, [keymap]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const ui = useUi.getState();
      const match = actionFor(event, current.current);
      if (!match) return;
      // While a dialog is open only the palette shortcut toggles it.
      if (ui.dialog) {
        if (match.action === 'palette' && ui.dialog.kind === 'palette') {
          event.preventDefault();
          ui.closeDialog();
        }
        return;
      }
      if (match.action !== 'palette' && isEditable(event.target)) return;
      if (run(match.action, match.digit)) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
}
