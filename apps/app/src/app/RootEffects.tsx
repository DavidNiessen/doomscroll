import { useSuspenseQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useTheme } from '@/features/theme/theme';
import { useUpdateChecks } from '@/features/updates/useUpdateChecks';
import { useSessionClock } from '@/features/wellbeing/session';
import { setLanguage } from '@/lib/i18n';
import { settingsQuery, useAccountEvents } from '@/lib/queries';
import { usePlayer } from '@/stores/player';

/** App-wide side effects that follow settings and the window state. */
export function RootEffects() {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const initialize = usePlayer((state) => state.initialize);
  const setSuspended = usePlayer((state) => state.setSuspended);

  useTheme(settings.theme);
  useSessionClock();
  useAccountEvents();
  useUpdateChecks();

  useEffect(() => {
    setLanguage(settings.language);
  }, [settings.language]);

  useEffect(() => {
    initialize({ muted: settings.playback.startMuted, volume: settings.playback.volume });
  }, [initialize, settings.playback.startMuted, settings.playback.volume]);

  // Nothing plays while the window is hidden or minimized.
  useEffect(() => {
    const update = () => {
      setSuspended('hidden', document.visibilityState === 'hidden');
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
    };
  }, [setSuspended]);

  return null;
}
