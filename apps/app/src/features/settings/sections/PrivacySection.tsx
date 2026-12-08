import { useSuspenseQuery } from '@tanstack/react-query';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field } from '@/components/ui/Field';
import { useHistoryActions } from '@/features/history/mutations';
import type { PrivacySettings } from '@/lib/bindings/PrivacySettings';
import { settingsQuery } from '@/lib/queries';

import { NumberField, SettingsGroup, SwitchField } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';
import { useWipeData } from '../useWipeData';

const RETENTION_DAYS = [7, 30, 90, 180, 365] as const;

function withRetention(privacy: PrivacySettings, days: number | undefined): PrivacySettings {
  const next = { ...privacy };
  if (days === undefined) delete next.historyRetentionDays;
  else next.historyRetentionDays = days;
  return next;
}

export function PrivacySection() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const update = useUpdateSettings();
  const history = useHistoryActions();
  const wipe = useWipeData();
  const [confirm, setConfirm] = useState<'history' | 'wipe' | null>(null);
  const privacy = settings.privacy;
  const setPrivacy = (recipe: (privacy: PrivacySettings) => PrivacySettings) => {
    update((current) => ({ ...current, privacy: recipe(current.privacy) }));
  };

  return (
    <>
      <div className="border-border bg-surface/40 mb-8 flex gap-3 rounded-lg border p-4">
        <ShieldCheck className="text-success size-5 shrink-0" aria-hidden />
        <p className="text-fg-muted text-sm">{t('settings.privacyPromise')}</p>
      </div>
      <SettingsGroup title={t('settings.historyTitle')}>
        <SwitchField
          label={t('settings.recordHistory')}
          hint={t('settings.recordHistoryHint')}
          checked={privacy.recordHistory}
          onCheckedChange={(recordHistory) => {
            setPrivacy((current) => ({ ...current, recordHistory }));
          }}
        />
        <NumberField
          label={t('settings.retention')}
          hint={t('settings.retentionHint')}
          value={privacy.historyRetentionDays}
          choices={RETENTION_DAYS}
          format={(count) => t('settings.days', { count })}
          noneLabel={t('settings.forever')}
          onChange={(days) => {
            setPrivacy((current) => withRetention(current, days));
          }}
        />
        <Field label={t('history.clear')} hint={t('settings.clearHistoryHint')}>
          <Button
            size="sm"
            onClick={() => {
              setConfirm('history');
            }}
          >
            {t('common.clear')}
          </Button>
        </Field>
      </SettingsGroup>
      <SettingsGroup title={t('settings.dangerTitle')}>
        <Field label={t('settings.wipe')} hint={t('settings.wipeHint')}>
          <Button
            size="sm"
            variant="danger"
            disabled={wipe.isPending}
            onClick={() => {
              setConfirm('wipe');
            }}
          >
            <Trash2 className="size-4" />
            {t('settings.wipeAction')}
          </Button>
        </Field>
      </SettingsGroup>

      <ConfirmDialog
        open={confirm === 'history'}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={t('history.clear')}
        body={t('history.clearConfirm')}
        confirmLabel={t('common.delete')}
        onConfirm={() => {
          setConfirm(null);
          void history.clear(null);
        }}
      />
      <ConfirmDialog
        open={confirm === 'wipe'}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={t('settings.wipe')}
        body={t('settings.wipeConfirm')}
        confirmLabel={t('settings.wipeAction')}
        pending={wipe.isPending}
        onConfirm={() => {
          setConfirm(null);
          wipe.mutate();
        }}
      />
    </>
  );
}
