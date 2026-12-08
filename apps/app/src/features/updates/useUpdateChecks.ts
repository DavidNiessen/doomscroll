import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { settingsQuery, useAppInfo } from '@/lib/queries';
import { toast } from '@/stores/toasts';

import { useUpdates } from './store';

/** Leaves the start to the feeds before asking GitHub. */
export const FIRST_CHECK_DELAY_MS = 10_000;
export const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

/**
 * Looks for a new version soon after start and twice a day, when the
 * build updates itself and the user has not turned that off. A version is
 * announced once, with a toast that leads to the About page.
 */
export function useUpdateChecks(): void {
  const { data: info } = useAppInfo();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const enabled = info?.updates === true && settings.updates.checkAutomatically;
  const navigate = useNavigate();
  const { t } = useTranslation();

  useEffect(() => {
    if (!enabled) return;
    const run = async () => {
      const updates = useUpdates.getState();
      const update = await updates.check({ quiet: true });
      if (!update || updates.announced === update.version) return;
      updates.markAnnounced(update.version);
      toast({
        message: t('updates.announce', { version: update.version }),
        duration: 12_000,
        action: {
          label: t('updates.view'),
          run: () => {
            void navigate({ to: '/settings', search: { section: 'about' } });
          },
        },
      });
    };
    const first = setTimeout(() => void run(), FIRST_CHECK_DELAY_MS);
    const every = setInterval(() => void run(), CHECK_INTERVAL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [enabled, navigate, t]);
}
