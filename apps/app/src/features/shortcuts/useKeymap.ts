import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { modKey } from '@/features/shell/keys';
import { settingsQuery } from '@/lib/queries';

import { type CustomBindings, resolveKeymap } from './keymap';
import { DEFAULT_SHORTCUTS, type Keymap, type ShortcutAction, shortcutHint } from './shortcuts';

const NONE: CustomBindings = {};

/** The keys the user changed, as saved in the settings. */
export function useCustomBindings(): CustomBindings {
  const { data } = useQuery({
    ...settingsQuery,
    select: (settings) => settings.shortcuts.bindings,
  });
  return data ?? NONE;
}

/** Every shortcut with the keys that trigger it now. */
export function useKeymap(): Keymap {
  const custom = useCustomBindings();
  return useMemo(() => (custom === NONE ? DEFAULT_SHORTCUTS : resolveKeymap(custom)), [custom]);
}

/** The keys of an action as a tooltip shows them: "Shift R", or empty when it has none. */
export function useShortcutHints(): (action: ShortcutAction) => string {
  const keymap = useKeymap();
  return useCallback(
    (action: ShortcutAction) => shortcutHint(action, modKey().trim(), keymap),
    [keymap],
  );
}
