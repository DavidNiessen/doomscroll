import { useEffect } from 'react';

import { columns } from '@/features/feed/columns';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';

import { actionFor, isEditable } from './shortcuts';

/** Seconds a seek shortcut jumps. */
const SEEK_SECONDS = 5;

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

/** Global keyboard shortcuts; mount once in the shell. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const ui = useUi.getState();
      const match = actionFor(event);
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

      const player = usePlayer.getState();
      const column = columns.get(player.focusedFeedId);
      const order = feedOrder();
      const position = player.focusedFeedId ? order.indexOf(player.focusedFeedId) : -1;

      switch (match.action) {
        case 'next':
          column?.next();
          break;
        case 'previous':
          column?.previous();
          break;
        case 'leftFeed':
          focusFeed(order[Math.max(0, position - 1)]);
          break;
        case 'rightFeed':
          focusFeed(order[Math.min(order.length - 1, position + 1)]);
          break;
        case 'focusFeed':
          focusFeed(order[(match.digit ?? 1) - 1]);
          break;
        case 'playPause':
          if (column) column.togglePause();
          else player.togglePaused();
          break;
        case 'mute':
          player.toggleMuted();
          break;
        case 'save':
          column?.toggleSave();
          break;
        case 'open':
          column?.openOriginal();
          break;
        case 'refresh':
          column?.refresh();
          break;
        case 'seekBack':
          column?.seekBy(-SEEK_SECONDS);
          break;
        case 'seekForward':
          column?.seekBy(SEEK_SECONDS);
          break;
        case 'fullscreen':
          // Only feeds on a board can take the whole board (not the viewer).
          if (player.focusedFeedId && order.includes(player.focusedFeedId)) {
            ui.setSolo(ui.soloFeedId === player.focusedFeedId ? null : player.focusedFeedId);
          }
          break;
        case 'exitFocus':
          if (!ui.soloFeedId) return;
          ui.setSolo(null);
          break;
        case 'palette':
          ui.openDialog({ kind: 'palette' });
          break;
        case 'help':
          ui.openDialog({ kind: 'shortcuts' });
          break;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
}
