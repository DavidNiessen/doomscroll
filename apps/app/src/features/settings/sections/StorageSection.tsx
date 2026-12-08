import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { api } from '@/lib/api';
import { bytes } from '@/lib/format';
import { toIpcError } from '@/lib/ipc';
import { keys, settingsQuery, useAppInfo } from '@/lib/queries';
import { toast } from '@/stores/toasts';

import { NumberField, SettingsGroup } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';

const MB = 1024 * 1024;
const CACHE_SIZES = [256, 512, 1024, 2048, 4096, 8192] as const;
const PREFETCH = [1, 2, 3, 5] as const;

export function StorageSection() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const info = useAppInfo();
  const update = useUpdateSettings();
  const used = info.data?.mediaCacheBytes ?? 0;
  const capacity = settings.media.cacheSizeMb * MB;
  const share = capacity > 0 ? Math.min(1, used / capacity) : 0;

  const clear = useMutation({
    mutationFn: api.media.clearCache,
    onSuccess: () => {
      toast(t('settings.cacheCleared'));
    },
    onError: (error) => {
      toast({ message: toIpcError(error).message, tone: 'danger' });
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.appInfo }),
  });

  return (
    <SettingsGroup description={t('settings.storageHint')}>
      <div className="py-3">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="font-medium">{t('settings.cacheUsage')}</span>
          <span className="text-fg-muted tabular-nums">
            {info.isPending
              ? '…'
              : t('settings.cacheOf', { used: bytes(used), total: bytes(capacity) })}
          </span>
        </div>
        <div
          role="meter"
          aria-label={t('settings.cacheUsage')}
          aria-valuemin={0}
          aria-valuemax={capacity}
          aria-valuenow={used}
          aria-valuetext={t('settings.cacheOf', { used: bytes(used), total: bytes(capacity) })}
          className="bg-surface-active mt-2 h-2 overflow-hidden rounded-full"
        >
          <div
            className="bg-accent h-full rounded-full transition-[width]"
            style={{ width: `${String(share * 100)}%` }}
          />
        </div>
      </div>
      <NumberField
        label={t('settings.cacheSize')}
        hint={t('settings.cacheSizeHint')}
        value={settings.media.cacheSizeMb}
        choices={CACHE_SIZES}
        format={(mb) => bytes(mb * MB)}
        onChange={(mb) => {
          if (mb === undefined) return;
          update((current) => ({ ...current, media: { ...current.media, cacheSizeMb: mb } }));
        }}
      />
      <NumberField
        label={t('settings.prefetch')}
        hint={t('settings.prefetchHint')}
        value={settings.media.prefetchCount || undefined}
        choices={PREFETCH}
        format={(count) => t('settings.videos', { count })}
        noneLabel={t('common.off')}
        onChange={(count) => {
          update((current) => ({
            ...current,
            media: { ...current.media, prefetchCount: count ?? 0 },
          }));
        }}
      />
      <Field label={t('settings.clearCache')} hint={t('settings.clearCacheHint')}>
        <Button
          size="sm"
          disabled={clear.isPending || used === 0}
          onClick={() => {
            clear.mutate();
          }}
        >
          {t('common.clear')}
        </Button>
      </Field>
    </SettingsGroup>
  );
}
