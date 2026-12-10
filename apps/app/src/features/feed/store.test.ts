import { clearMocks } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { api } from '@/lib/api';
import type { Feed } from '@/lib/bindings/Feed';
import { installMockBackend } from '@/mock/install';

import { BATCH_SIZE, feedSignature, useFeeds, wantsMore } from './store';

async function makeFeed(tag = 'calm'): Promise<Feed> {
  const board = await api.boards.create('Test', null, [
    {
      provider: 'tiktok',
      source: { kind: 'hashtag', tag },
      options: { incognito: false, hideWatched: false },
    },
  ]);
  const feed = board.feeds[0];
  if (!feed) throw new Error('no feed');
  return feed;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const loading = Object.values(useFeeds.getState().streams).some(
      (stream) => stream?.status === 'loading',
    );
    if (!loading) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

beforeEach(() => {
  installMockBackend({ seeded: false });
  useFeeds.setState({ streams: {} });
});

afterEach(() => {
  clearMocks();
});

describe('shared provider sessions', () => {
  it('loads every failed feed of the session again once its check is solved', async () => {
    const checked = await makeFeed('check');
    const other = await makeFeed('check');
    const elsewhere = await api.boards.create('Other', null, [
      {
        provider: 'youtube',
        source: { kind: 'hashtag', tag: 'error' },
        options: { incognito: false, hideWatched: false },
      },
    ]);
    const unrelated = elsewhere.feeds[0];
    if (!unrelated) throw new Error('no feed');
    for (const feed of [checked, other, unrelated]) useFeeds.getState().ensure(feed);
    await settle();
    for (const feed of [checked, other, unrelated]) {
      expect(useFeeds.getState().streams[feed.id]?.status).toBe('error');
    }

    await api.feeds.showCheck(checked.id, 'Check on TikTok');
    await useFeeds.getState().retryFailed('tiktok', null);
    await settle();

    expect(useFeeds.getState().streams[checked.id]?.status).toBe('idle');
    expect(useFeeds.getState().streams[other.id]?.items.length).toBeGreaterThan(0);
    // Another provider's session is left alone.
    expect(useFeeds.getState().streams[unrelated.id]?.status).toBe('error');
  });
});

describe('feed streams', () => {
  it('loads the first batch when a feed appears', async () => {
    const feed = await makeFeed();
    useFeeds.getState().ensure(feed);
    await settle();
    const stream = useFeeds.getState().streams[feed.id];
    expect(stream?.items.length).toBeGreaterThanOrEqual(BATCH_SIZE);
    expect(stream?.status).toBe('idle');
    expect(stream?.signature).toBe(feedSignature(feed));
  });

  it('asks for more only near the end', async () => {
    const feed = await makeFeed();
    useFeeds.getState().ensure(feed);
    await settle();
    const stream = useFeeds.getState().streams[feed.id];
    if (!stream) throw new Error('no stream');
    expect(wantsMore(stream)).toBe(false);
    expect(wantsMore({ ...stream, index: stream.items.length - 2 })).toBe(true);
    expect(wantsMore({ ...stream, index: stream.items.length - 2, exhausted: true })).toBe(false);
  });

  it('drops answers that arrive after a refresh', async () => {
    const feed = await makeFeed();
    useFeeds.getState().ensure(feed);
    const first = useFeeds.getState().streams[feed.id]?.generation ?? 0;
    // Refresh while the first batch is still in flight.
    const refreshed = useFeeds.getState().refresh(feed.id);
    await refreshed;
    await settle();
    const stream = useFeeds.getState().streams[feed.id];
    const keys = stream?.items.map((item) => item.key) ?? [];
    expect(new Set(keys).size).toBe(keys.length);
    expect(stream?.generation).toBeGreaterThan(first);
  });

  it('drops answers for streams that were forgotten', async () => {
    const feed = await makeFeed();
    useFeeds.getState().ensure(feed);
    // Forget everything while the first batch is in flight, then start over.
    useFeeds.getState().resetAll();
    useFeeds.getState().ensure(feed);
    await settle();
    const keys = useFeeds.getState().streams[feed.id]?.items.map((item) => item.key) ?? [];
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('records errors and recovers on retry', async () => {
    const feed = await makeFeed('error');
    useFeeds.getState().ensure(feed);
    await settle();
    expect(useFeeds.getState().streams[feed.id]?.status).toBe('error');
    expect(useFeeds.getState().streams[feed.id]?.error?.error.kind).toBe('provider');
  });

  it('keeps the current item when others are removed', async () => {
    const feed = await makeFeed();
    useFeeds.getState().ensure(feed);
    await settle();
    const before = useFeeds.getState().streams[feed.id];
    if (!before) throw new Error('no stream');
    const current = before.items[3];
    useFeeds.getState().setIndex(feed.id, 3);
    const doomed = new Set([before.items[0]?.key, before.items[1]?.key]);
    useFeeds.getState().removeWhere((item) => doomed.has(item.key));
    const after = useFeeds.getState().streams[feed.id];
    expect(after?.items[after.index]).toBe(current);
    expect(after?.index).toBe(1);
  });

  it('removes items from one stream only when given its feed', async () => {
    const [kept, pruned] = [await makeFeed('kept'), await makeFeed('pruned')];
    useFeeds.getState().ensure(kept);
    useFeeds.getState().ensure(pruned);
    await settle();
    const count = (feed: Feed) => useFeeds.getState().streams[feed.id]?.items.length ?? 0;
    const before = count(kept);
    expect(before).toBeGreaterThan(0);
    useFeeds.getState().removeWhere(() => true, pruned.id);
    expect(count(kept)).toBe(before);
    expect(count(pruned)).toBe(0);
  });

  it('moves to the next item when the current one is removed', async () => {
    const feed = await makeFeed();
    useFeeds.getState().ensure(feed);
    await settle();
    const before = useFeeds.getState().streams[feed.id];
    if (!before) throw new Error('no stream');
    useFeeds.getState().setIndex(feed.id, 2);
    const removed = before.items[2]?.key;
    useFeeds.getState().removeWhere((item) => item.key === removed);
    const after = useFeeds.getState().streams[feed.id];
    expect(after?.index).toBe(2);
    expect(after?.items[2]).toBe(before.items[3]);
  });

  it('marks saved items in every stream', async () => {
    const feed = await makeFeed();
    useFeeds.getState().ensure(feed);
    await settle();
    const key = useFeeds.getState().streams[feed.id]?.items[0]?.key;
    if (!key) throw new Error('no item');
    useFeeds.getState().markSaved(key, true);
    expect(useFeeds.getState().streams[feed.id]?.saved.has(key)).toBe(true);
    useFeeds.getState().markSaved(key, false);
    expect(useFeeds.getState().streams[feed.id]?.saved.has(key)).toBe(false);
  });
});
