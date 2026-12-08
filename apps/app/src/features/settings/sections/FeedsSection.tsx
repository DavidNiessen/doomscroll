import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import type { FeedSettings } from '@/lib/bindings/FeedSettings';
import { duration } from '@/lib/format';
import { withOptional } from '@/lib/optional';
import { settingsQuery } from '@/lib/queries';

import { NumberField, SettingsGroup, SwitchField } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';

const MIN_SECONDS = [5, 10, 15, 30, 60] as const;
const MAX_SECONDS = [15, 30, 60, 90, 180, 600] as const;

export function FeedsSection() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const update = useUpdateSettings();
  const feed = settings.feed;
  const setFeed = (recipe: (feed: FeedSettings) => FeedSettings) => {
    update((current) => ({ ...current, feed: recipe(current.feed) }));
  };
  const seconds = (value: number) => duration(value * 1000);
  const { minDurationSecs: min, maxDurationSecs: max } = feed;
  const bounds = (value: number | undefined, other: number | undefined, lower: boolean) =>
    value !== undefined && other !== undefined && (lower ? value >= other : value <= other);

  return (
    <>
      <SettingsGroup description={t('settings.feedsHint')}>
        <SwitchField
          label={t('settings.hideWatched')}
          hint={t('settings.hideWatchedHint')}
          checked={feed.hideWatched}
          onCheckedChange={(hideWatched) => {
            setFeed((current) => ({ ...current, hideWatched }));
          }}
        />
        <SwitchField
          label={t('settings.dedupe')}
          hint={t('settings.dedupeHint')}
          checked={feed.dedupeAcrossFeeds}
          onCheckedChange={(dedupeAcrossFeeds) => {
            setFeed((current) => ({ ...current, dedupeAcrossFeeds }));
          }}
        />
        <SwitchField
          label={t('settings.hideSponsored')}
          checked={feed.hideSponsored}
          onCheckedChange={(hideSponsored) => {
            setFeed((current) => ({ ...current, hideSponsored }));
          }}
        />
      </SettingsGroup>
      <SettingsGroup title={t('settings.lengthTitle')} description={t('settings.lengthHint')}>
        <NumberField
          label={t('settings.minDuration')}
          value={min}
          // Never shorter than the longest allowed.
          choices={MIN_SECONDS.filter((value) => !bounds(value, max, true))}
          format={seconds}
          noneLabel={t('settings.any')}
          onChange={(value) => {
            setFeed((current) => withOptional(current, 'minDurationSecs', value));
          }}
        />
        <NumberField
          label={t('settings.maxDuration')}
          value={max}
          choices={MAX_SECONDS.filter((value) => !bounds(value, min, false))}
          format={seconds}
          noneLabel={t('settings.any')}
          onChange={(value) => {
            setFeed((current) => withOptional(current, 'maxDurationSecs', value));
          }}
        />
      </SettingsGroup>
    </>
  );
}
