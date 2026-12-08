import type { TFunction } from 'i18next';

import type { Feed } from './bindings/Feed';
import type { FeedSource } from './bindings/FeedSource';
import type { ProviderId } from './bindings/ProviderId';

export function providerName(t: TFunction, provider: ProviderId): string {
  return t(`providers.${provider}`);
}

/** "For You", "#cats", "@someone", "“query”". */
export function sourceLabel(t: TFunction, source: FeedSource): string {
  switch (source.kind) {
    case 'forYou':
      return t('sources.forYou');
    case 'following':
      return t('sources.following');
    case 'hashtag':
      return t('sources.hashtagLabel', { tag: source.tag });
    case 'creator':
      return t('sources.creatorLabel', { handle: source.handle });
    case 'search':
      return t('sources.searchLabel', { query: source.query });
  }
}

export function feedTitle(t: TFunction, feed: Pick<Feed, 'title' | 'source'>): string {
  return feed.title ?? sourceLabel(t, feed.source);
}
