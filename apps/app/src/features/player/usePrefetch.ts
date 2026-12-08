import { useSuspenseQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { api } from '@/lib/api';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import { settingsQuery } from '@/lib/queries';

/** The URLs worth preloading for an item: its media start and poster. */
export function prefetchUrls(item: FeedItem): string[] {
  const urls: string[] = [];
  if (item.media.kind === 'video' && item.media.variants[0]) urls.push(item.media.variants[0].url);
  if (item.media.kind === 'images' && item.media.images[0]) urls.push(item.media.images[0].url);
  if (item.thumbnail) urls.push(item.thumbnail.url);
  return urls;
}

/**
 * Asks the media proxy to warm up the items after `index`, as many as the
 * settings allow, each URL once per list.
 */
export function usePrefetch(items: readonly FeedItem[], index: number): void {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const count = settings.media.prefetchCount;
  const prefetched = useRef(new Set<string>());

  useEffect(() => {
    if (!count) return;
    const urls = items
      .slice(index + 1, index + 1 + count)
      .flatMap(prefetchUrls)
      .filter((url) => !prefetched.current.has(url));
    if (urls.length === 0) return;
    for (const url of urls) prefetched.current.add(url);
    api.media.prefetch(urls).catch(() => undefined);
  }, [items, index, count]);
}
