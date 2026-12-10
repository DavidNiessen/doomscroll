import { useSuspenseQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import type { FeedSettings } from '@/lib/bindings/FeedSettings';
import { settingsQuery } from '@/lib/queries';

import { SettingsGroup, SwitchField } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';

/** Rules for every feed at once. Each feed sets its own in the feed dialog. */
export function FeedsSection() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const update = useUpdateSettings();
  const feed = settings.feed;
  const setFeed = (recipe: (feed: FeedSettings) => FeedSettings) => {
    update((current) => ({ ...current, feed: recipe(current.feed) }));
  };

  return (
    <SettingsGroup description={t('settings.feedsHint')}>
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
  );
}
