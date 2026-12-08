import { useSuspenseQuery } from '@tanstack/react-query';
import { Timer } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Tooltip } from '@/components/ui/Tooltip';
import { clock } from '@/lib/format';
import { settingsQuery } from '@/lib/queries';

import { useSession } from './session';

/** The running session time, if the user wants to see it. */
export function SessionTimer({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const seconds = useSession((state) => Math.floor(state.activeMs / 1000));
  if (!settings.wellbeing.showSessionTimer) return null;
  const minutes = Math.floor(seconds / 60);
  return (
    <Tooltip content={t('stats.session')} side={compact ? 'right' : 'top'}>
      <span
        role="timer"
        aria-label={`${t('stats.session')}: ${clock(seconds)}`}
        className="text-fg-muted inline-flex items-center gap-1.5 px-1.5 font-mono text-xs tabular-nums"
      >
        <Timer className="size-3.5" aria-hidden />
        {compact ? `${String(minutes)}m` : clock(seconds)}
      </span>
    </Tooltip>
  );
}
