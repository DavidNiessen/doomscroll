import { describe, expect, it, vi } from 'vitest';

import { api } from '@/lib/api';
import { IpcError } from '@/lib/ipc';

import { installMockBackend } from './install';

describe('mock backend', () => {
  it('starts with a sample board when seeded', async () => {
    installMockBackend({ seeded: true });
    const boards = await api.boards.list();
    expect(boards.length).toBeGreaterThan(0);
    expect((await api.settings.get()).onboardingCompleted).toBe(true);
  });

  it('starts empty and in onboarding when fresh', async () => {
    installMockBackend({ seeded: false });
    expect(await api.boards.list()).toEqual([]);
    expect((await api.settings.get()).onboardingCompleted).toBe(false);
  });

  it('pages through a feed without repeating items', async () => {
    installMockBackend({ seeded: false });
    const board = await api.boards.create('Test', null, [
      {
        provider: 'youtube',
        source: { kind: 'forYou' },
        options: { incognito: false, hideWatched: false },
      },
    ]);
    const feed = board.feeds[0];
    if (!feed) throw new Error('board has no feed');
    const first = await api.feeds.next(feed.id, 8, false);
    const second = await api.feeds.next(feed.id, 8, false);
    expect(first.items.length).toBeGreaterThanOrEqual(8);
    const keys = [...first.items, ...second.items].map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('applies the video length and hiding of watched videos of each feed', async () => {
    installMockBackend({ seeded: false });
    // Every mock video is six seconds long.
    const board = await api.boards.create('Rules', null, [
      {
        provider: 'tiktok',
        source: { kind: 'hashtag', tag: 'long' },
        options: { incognito: false, hideWatched: false, minDurationSecs: 10 },
      },
      {
        provider: 'tiktok',
        source: { kind: 'hashtag', tag: 'short' },
        options: { incognito: false, hideWatched: true, maxDurationSecs: 10 },
      },
    ]);
    const [long, short] = board.feeds;
    if (!long || !short) throw new Error('board has no feeds');
    const none = await api.feeds.next(long.id, 4, false);
    expect(none.items).toEqual([]);
    expect(none.hidden).toBeGreaterThan(0);

    const first = await api.feeds.next(short.id, 4, false);
    const watched = first.items[0];
    if (!watched) throw new Error('the feed is empty');
    await api.watch.record({
      itemKey: watched.key,
      feedId: short.id,
      boardId: board.id,
      watchMs: 1000,
      completed: false,
    });
    const again = await api.feeds.next(short.id, 4, true);
    expect(again.items.map((item) => item.key)).not.toContain(watched.key);
    expect(again.hidden).toBe(1);
  });

  it('refuses a shortest video longer than the longest, like the real backend', async () => {
    installMockBackend({ seeded: false });
    const failure = await api.boards
      .create('Nothing', null, [
        {
          provider: 'tiktok',
          source: { kind: 'forYou' },
          options: {
            incognito: false,
            hideWatched: false,
            minDurationSecs: 60,
            maxDurationSecs: 30,
          },
        },
      ])
      .catch((error: unknown) => error);
    expect((failure as IpcError).error).toMatchObject({ kind: 'invalid' });
  });

  it('rejects with structured errors', async () => {
    installMockBackend({ seeded: false });
    const board = await api.boards.create('Broken', null, [
      {
        provider: 'tiktok',
        source: { kind: 'hashtag', tag: 'error' },
        options: { incognito: false, hideWatched: false },
      },
    ]);
    const feed = board.feeds[0];
    if (!feed) throw new Error('board has no feed');
    const failure = await api.feeds.next(feed.id, 8, false).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(IpcError);
    expect((failure as IpcError).error).toMatchObject({
      kind: 'provider',
      error: { code: 'network' },
    });
  });

  it('refuses feeds that need an account when none is given', async () => {
    installMockBackend({ seeded: false });
    const failure = await api.boards
      .create('Reels', null, [
        {
          provider: 'instagram',
          source: { kind: 'forYou' },
          options: { incognito: false, hideWatched: false },
        },
      ])
      .catch((error: unknown) => error);
    expect((failure as IpcError).error).toEqual({
      kind: 'provider',
      error: { code: 'authRequired' },
    });
  });

  it('opens only the links the app may open, like the real backend', async () => {
    installMockBackend({ seeded: false });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await api.openInBrowser('https://github.com/DavidNiessen/doomscroll');
    expect(open).toHaveBeenCalledOnce();
    await expect(api.openInBrowser('https://example.com/')).rejects.toMatchObject({
      error: { kind: 'invalid' },
    });
    expect(open).toHaveBeenCalledOnce();
    open.mockRestore();
  });
});
