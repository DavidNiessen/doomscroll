import { useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { localDateKey } from '@/lib/dates';
import { duration, screenTime } from '@/lib/format';
import { settingsQuery } from '@/lib/queries';
import { usePlayer } from '@/stores/player';
import { toast } from '@/stores/toasts';

import { useDismissals } from './dismissals';
import { dueNudge, overLimit } from './nudges';
import { useSession } from './session';
import { useTodayScreenTime } from './today';

const MINUTE = 60_000;

/** Turns the whole UI grey while `active`. */
function useGrayscale(active: boolean): void {
  useEffect(() => {
    document.documentElement.classList.toggle('ds-grayscale', active);
    return () => {
      document.documentElement.classList.remove('ds-grayscale');
    };
  }, [active]);
}

/**
 * Steps in when the daily limit is reached and when a break is due, as
 * set in the wellbeing settings. Videos hold while it asks; taking the
 * break pauses them until you play one again.
 */
export function WellbeingNudges() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const today = useTodayScreenTime();
  const session = useSession(
    useShallow((state) => ({ startedAt: state.startedAt, activeMs: state.activeMs })),
  );
  const dismissals = useDismissals();
  const { dailyLimitMinutes, breakReminderMinutes, grayscaleAfterLimit } = settings.wellbeing;
  const limitMs = dailyLimitMinutes ? dailyLimitMinutes * MINUTE : undefined;
  const todayKey = localDateKey(new Date());

  const nudge = dueNudge({
    todayMs: today,
    limitMs,
    limitDismissedOn: dismissals.limitDismissedOn,
    todayKey,
    sessionStartedAt: session.startedAt,
    sessionMs: session.activeMs,
    breakMs: breakReminderMinutes ? breakReminderMinutes * MINUTE : undefined,
    breakDismissed: dismissals.breakDismissed,
  });

  useGrayscale(grayscaleAfterLimit && overLimit(today, limitMs));

  useEffect(() => {
    usePlayer.getState().setSuspended('nudge', nudge !== null);
  }, [nudge]);
  useEffect(
    () => () => {
      usePlayer.getState().setSuspended('nudge', false);
    },
    [],
  );

  const dismiss = (takeBreak: boolean) => {
    if (nudge === 'limit') dismissals.dismissLimit(todayKey);
    // Either way, the next break is a full interval away.
    dismissals.dismissBreak({ sessionStartedAt: session.startedAt, sessionMs: session.activeMs });
    if (takeBreak) {
      usePlayer.getState().setPaused(true);
      toast(t('stats.breakStarted'));
    }
  };

  const limitText = limitMs === undefined ? '' : duration(limitMs);
  return (
    <Dialog
      open={nudge !== null}
      onOpenChange={(open) => {
        if (!open) dismiss(false);
      }}
      size="sm"
      title={nudge === 'limit' ? t('stats.limitReached') : t('stats.breakTitle')}
      description={
        nudge === 'limit'
          ? t('stats.limitBody', { limit: limitText })
          : t('stats.breakBody', { duration: screenTime(session.activeMs) })
      }
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              dismiss(false);
            }}
          >
            {t('stats.keepGoing')}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              dismiss(true);
            }}
          >
            {t('stats.takeBreak')}
          </Button>
        </>
      }
    >
      <Link
        to="/settings"
        search={{ section: 'wellbeing' }}
        onClick={() => {
          dismiss(false);
        }}
        className="text-fg-muted hover:text-fg text-sm underline underline-offset-2"
      >
        {t('stats.changeReminders')}
      </Link>
    </Dialog>
  );
}
