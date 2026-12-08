import { useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChartColumn } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { WellbeingSettings } from '@/lib/bindings/WellbeingSettings';
import { duration } from '@/lib/format';
import { withOptional } from '@/lib/optional';
import { settingsQuery } from '@/lib/queries';

import { NumberField, SettingsGroup, SwitchField } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';

const LIMITS = [15, 30, 45, 60, 90, 120, 180] as const;
const BREAKS = [10, 15, 20, 30, 45, 60] as const;

export function WellbeingSection() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const update = useUpdateSettings();
  const wellbeing = settings.wellbeing;
  const setWellbeing = (recipe: (wellbeing: WellbeingSettings) => WellbeingSettings) => {
    update((current) => ({ ...current, wellbeing: recipe(current.wellbeing) }));
  };
  const minutes = (value: number) => duration(value * 60_000);

  return (
    <>
      <SettingsGroup description={t('settings.wellbeingHint')}>
        <NumberField
          label={t('settings.dailyLimit')}
          hint={t('settings.dailyLimitHint')}
          value={wellbeing.dailyLimitMinutes}
          choices={LIMITS}
          format={minutes}
          noneLabel={t('common.off')}
          onChange={(value) => {
            setWellbeing((current) => withOptional(current, 'dailyLimitMinutes', value));
          }}
        />
        {wellbeing.dailyLimitMinutes !== undefined && (
          <SwitchField
            label={t('settings.grayscale')}
            hint={t('settings.grayscaleHint')}
            checked={wellbeing.grayscaleAfterLimit}
            onCheckedChange={(grayscaleAfterLimit) => {
              setWellbeing((current) => ({ ...current, grayscaleAfterLimit }));
            }}
          />
        )}
        <NumberField
          label={t('settings.breakReminder')}
          hint={t('settings.breakReminderHint')}
          value={wellbeing.breakReminderMinutes}
          choices={BREAKS}
          format={(value) => t('settings.every', { duration: minutes(value) })}
          noneLabel={t('common.off')}
          onChange={(value) => {
            setWellbeing((current) => withOptional(current, 'breakReminderMinutes', value));
          }}
        />
        <SwitchField
          label={t('settings.sessionTimer')}
          hint={t('settings.sessionTimerHint')}
          checked={wellbeing.showSessionTimer}
          onCheckedChange={(showSessionTimer) => {
            setWellbeing((current) => ({ ...current, showSessionTimer }));
          }}
        />
      </SettingsGroup>
      <Link
        to="/stats"
        className="hover:bg-surface-hover border-border inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium"
      >
        <ChartColumn className="size-4" />
        {t('settings.seeStats')}
      </Link>
    </>
  );
}
