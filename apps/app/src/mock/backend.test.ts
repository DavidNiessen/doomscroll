import { clearMocks } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';

import { api } from '@/lib/api';
import { IpcError } from '@/lib/ipc';

import { installMockBackend } from './install';

afterEach(() => {
  clearMocks();
});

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
      { provider: 'youtube', source: { kind: 'forYou' }, options: { incognito: false } },
    ]);
    const feed = board.feeds[0];
    if (!feed) throw new Error('board has no feed');
    const first = await api.feeds.next(feed.id, 8, false);
    const second = await api.feeds.next(feed.id, 8, false);
    expect(first.items.length).toBeGreaterThanOrEqual(8);
    const keys = [...first.items, ...second.items].map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('rejects with structured errors', async () => {
    installMockBackend({ seeded: false });
    const board = await api.boards.create('Broken', null, [
      {
        provider: 'tiktok',
        source: { kind: 'hashtag', tag: 'error' },
        options: { incognito: false },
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
        { provider: 'instagram', source: { kind: 'forYou' }, options: { incognito: false } },
      ])
      .catch((error: unknown) => error);
    expect((failure as IpcError).error).toEqual({
      kind: 'provider',
      error: { code: 'authRequired' },
    });
  });
});
