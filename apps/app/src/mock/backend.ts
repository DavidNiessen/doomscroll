/**
 * An in-memory stand-in for the Rust backend, answering the same commands
 * with the same rules. It lets the UI run in a plain browser
 * (`pnpm dev:ui`), in unit tests and in end-to-end tests.
 *
 * Special hashtags make failures reproducible: `#error` fails with a
 * network error, `#refused` with a refused request, `#check` asks for a
 * check that the user is human until it is shown (`feed_show_check`),
 * `#empty` has no items and `#slow` answers after a delay. On YouTube,
 * `#embed` has items that play through the embed page.
 */
import { emit } from '@tauri-apps/api/event';

import { DEFAULT_COLLECTION } from '@/features/library/collections';
import { EVENTS } from '@/lib/api';
import type { Account } from '@/lib/bindings/Account';
import type { AppSettings } from '@/lib/bindings/AppSettings';
import type { Board } from '@/lib/bindings/Board';
import type { Collection } from '@/lib/bindings/Collection';
import type { CommandError } from '@/lib/bindings/CommandError';
import type { Feed } from '@/lib/bindings/Feed';
import type { FeedBatch } from '@/lib/bindings/FeedBatch';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import type { FilterRule } from '@/lib/bindings/FilterRule';
import type { FilterRuleKind } from '@/lib/bindings/FilterRuleKind';
import type { HistoryEntry } from '@/lib/bindings/HistoryEntry';
import type { LibraryEntry } from '@/lib/bindings/LibraryEntry';
import type { LibraryQuery } from '@/lib/bindings/LibraryQuery';
import type { NewFeed } from '@/lib/bindings/NewFeed';
import type { ProviderId } from '@/lib/bindings/ProviderId';
import type { UpdateInfo } from '@/lib/bindings/UpdateInfo';
import type { UpdateProgress } from '@/lib/bindings/UpdateProgress';
import type { UsageStats } from '@/lib/bindings/UsageStats';
import type { WatchReport } from '@/lib/bindings/WatchReport';
import type { WindowButton } from '@/lib/bindings/WindowButton';
import type { WindowChrome } from '@/lib/bindings/WindowChrome';
import { localDateKey } from '@/lib/dates';
import { isOpenable } from '@/lib/links';
import { isValidLength, outsideLength } from '@/lib/videoLength';

import { hash, makeItem, PROVIDERS, random } from './data';

const PAGE_SIZE = 6;

export function defaultSettings(): AppSettings {
  return {
    theme: 'system',
    titleBar: 'custom',
    playback: {
      autoplay: true,
      autoAdvance: false,
      loopVideos: true,
      startMuted: false,
      defaultRate: 1,
      volume: 0.8,
      audioFocus: 'hover',
      quality: 'auto',
    },
    feed: {
      dedupeAcrossFeeds: true,
      hideSponsored: true,
    },
    privacy: { recordHistory: true, historyRetentionDays: 90 },
    wellbeing: {
      breakReminderMinutes: 30,
      grayscaleAfterLimit: true,
      showSessionTimer: true,
    },
    media: { cacheSizeMb: 1024, prefetchCount: 2 },
    updates: { checkAutomatically: true },
    shortcuts: { bindings: {} },
    onboardingCompleted: false,
  };
}

/** Feeds of one provider and account share a provider session. */
function sessionKey(feed: Feed): string {
  return `${feed.provider}/${feed.accountId ?? 'guest'}`;
}

function fail(error: CommandError): never {
  // The value itself is what Tauri rejects with.
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw error;
}

/** Whether an optional IPC argument is absent; Rust's `Option` accepts both. */
function isNone(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function uuid(): string {
  return crypto.randomUUID();
}

interface Stream {
  page: number;
  delivered: Set<string>;
  exhausted: boolean;
}

export interface MockOptions {
  /** Start with onboarding done and a sample board. */
  seeded?: boolean;
  /** Delay every command by this many milliseconds. */
  latencyMs?: number;
  /**
   * Act as a build that updates itself. `null` means it is up to date; a
   * version means that one is waiting.
   */
  update?: string | null;
  /**
   * Act as the desktop app on a system whose title bar the app draws,
   * with the window controls where that system puts them.
   */
  chrome?: MockChrome;
}

/** A desktop system for {@link MockOptions.chrome}. */
export interface MockChrome {
  style: 'macos' | 'windows' | 'linux';
  /** The controls on the left and on the right; the system's when unset. */
  start?: WindowButton[];
  end?: WindowButton[];
}

const ALL_BUTTONS: WindowButton[] = ['minimize', 'maximize', 'close'];

export class MockBackend {
  settings = defaultSettings();
  boards: Board[] = [];
  accounts: Account[] = [];
  filters: FilterRule[] = [];
  collections: Collection[] = [
    { id: DEFAULT_COLLECTION, name: 'Saved', itemCount: 0, createdAt: Date.now() },
  ];
  /** One row per item and collection, newest first, like `saved_items`. */
  saves: Save[] = [];
  history: Omit<HistoryEntry, 'saved'>[] = [];
  usage: { startedAt: number; endedAt: number }[] = [];
  mediaCacheBytes = 48 * 1024 * 1024;
  /** See {@link MockOptions.update}; `undefined` is a build without updates. */
  update: string | null | undefined;
  /** Release notes of the update on offer; GitHub's kind when unset. */
  updateNotes: string | undefined;
  /** Make the next update check or install fail. */
  failUpdates = false;
  restarts = 0;
  /** See {@link MockOptions.chrome}; `undefined` is a browser or a phone. */
  readonly chrome: MockChrome | undefined;
  /** The window, as the window controls and the title bar left it. */
  readonly window = {
    maximized: false,
    minimized: false,
    closed: false,
    drags: 0,
    /** Where the last window menu opened. */
    menuAt: null as { x: number; y: number } | null,
  };
  readonly calls: { command: string; args: Record<string, unknown> }[] = [];

  /** Provider sessions (`provider/account`) whose check was solved. */
  private verified = new Set<string>();
  private streams = new Map<string, Stream>();
  private owners = new Map<string, string>();
  private recent = new Map<string, FeedItem>();
  private historyId = 1;
  private readonly latencyMs: number;

  constructor(options: MockOptions = {}) {
    this.latencyMs = options.latencyMs ?? 0;
    this.update = options.update;
    this.chrome = options.chrome;
    if (options.seeded) this.seed();
  }

  /** What a finished sign-in leaves behind: a new active account. */
  private signIn(provider: ProviderId): Account {
    const count = this.accounts.filter((a) => a.provider === provider).length;
    const name = PROVIDERS.find((p) => p.id === provider)?.name.split(' ')[0] ?? provider;
    const account: Account = {
      id: uuid(),
      provider,
      label: count === 0 ? name : `${name} ${count + 1}`,
      handle: `you_on_${provider}`,
      status: 'active',
      createdAt: Date.now(),
    };
    this.accounts.push(account);
    return account;
  }

  private seed(): void {
    this.settings.onboardingCompleted = true;
    // Several feeds of the same provider side by side, signed in and out.
    const instagram = this.signIn('instagram');
    this.createBoard('Everything', '🌀', [
      newFeed('tiktok', { kind: 'forYou' }),
      newFeed('tiktok', { kind: 'hashtag', tag: 'diy' }),
      newFeed('youtube', { kind: 'forYou' }),
      { ...newFeed('instagram', { kind: 'forYou' }), accountId: instagram.id },
      {
        ...newFeed('instagram', { kind: 'creator', handle: 'tinykitchen' }),
        accountId: instagram.id,
      },
    ]);
    this.createBoard('Morning mix', '☕', [
      newFeed('tiktok', { kind: 'forYou' }),
      newFeed('youtube', { kind: 'forYou' }),
      newFeed('tiktok', { kind: 'hashtag', tag: 'calm' }),
    ]);
    this.createBoard('Food', '🍜', [newFeed('youtube', { kind: 'hashtag', tag: 'food' })]);
    this.seedLibrary();
  }

  /** A few saves in two collections and three days of history. */
  private seedLibrary(): void {
    const now = Date.now();
    const recipes: Collection = {
      id: uuid(),
      name: 'Recipes',
      itemCount: 0,
      createdAt: now - 5 * DAY_MS,
    };
    this.collections.push(recipes);
    const providers: ProviderId[] = ['tiktok', 'youtube', 'instagram'];
    for (let index = 0; index < 14; index++) {
      const provider = providers[index % providers.length] ?? 'tiktok';
      const item = makeItem(provider, { kind: 'hashtag', tag: 'saved' }, index + 1);
      const savedAt = now - index * 3_600_000 * 7;
      this.saves.push({ item, collectionId: DEFAULT_COLLECTION, savedAt });
      if (index % 3 === 0) this.saves.push({ item, collectionId: recipes.id, savedAt });
    }
    for (let index = 0; index < 24; index++) {
      const provider = providers[(index + 1) % providers.length] ?? 'tiktok';
      const item = makeItem(provider, { kind: 'forYou' }, index + 100);
      this.history.push({
        id: this.historyId++,
        item,
        watchedAt: now - index * 3_600_000 * 2.5 - 60_000,
        watchMs: 2_000 + ((index * 1_700) % 9_000),
        completed: index % 4 === 0,
      });
    }
  }

  /** What `window_chrome` answers: what the real one would here. */
  windowChrome(): WindowChrome {
    const chrome = this.chrome;
    const custom = chrome !== undefined && this.settings.titleBar === 'custom';
    return {
      available: chrome !== undefined,
      style: custom ? chrome.style : 'system',
      start: custom ? (chrome.start ?? []) : [],
      end: custom ? (chrome.end ?? (chrome.style === 'macos' ? [] : ALL_BUTTONS)) : [],
      doubleClick: 'toggleMaximize',
      restartRequired: false,
    };
  }

  async handle(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
    this.calls.push({ command, args });
    // Real IPC is always asynchronous; never answer in the same task.
    await sleep(this.latencyMs);
    const handler = this.handlers[command];
    if (!handler) fail({ kind: 'internal', message: `unknown command ${command}` });
    return handler(args);
  }

  private readonly handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
    app_info: () => ({
      version: '0.1.0',
      platform: 'mock',
      mobile: false,
      mediaCacheBytes: this.mediaCacheBytes,
      updates: this.update !== undefined,
    }),
    providers: () => PROVIDERS,

    window_chrome: () => this.windowChrome(),
    window_system_menu: ({ x, y }) => {
      this.window.menuAt = { x: x as number, y: y as number };
      return null;
    },
    // What the window controls and the title bar ask of Tauri's window API.
    'plugin:window|minimize': () => {
      this.window.minimized = true;
      return null;
    },
    'plugin:window|toggle_maximize': () => {
      this.window.maximized = !this.window.maximized;
      return null;
    },
    'plugin:window|close': () => {
      this.window.closed = true;
      return null;
    },
    'plugin:window|start_dragging': () => {
      this.window.drags++;
      return null;
    },
    'plugin:window|is_maximized': () => this.window.maximized,
    'plugin:window|is_fullscreen': () => false,
    'plugin:window|is_focused': () => true,
    // The page the test server builds beside the app, on another origin
    // as in the app (see vite.embed.config.ts).
    embed_page_url: () => {
      const url = new URL('/embed/', window.location.href);
      if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
      return url.href;
    },
    open_in_browser: ({ url }) => {
      const origins = PROVIDERS.map((provider) => provider.origin);
      if (!isOpenable(url as string, origins)) {
        fail({
          kind: 'invalid',
          message: 'only links to supported providers and to Doomscroll can be opened',
        });
      }
      window.open(url as string, '_blank', 'noopener');
      return null;
    },

    boards_list: () => this.boards.map(cloneBoard),
    board_create: ({ name, icon, feeds }) =>
      cloneBoard(this.createBoard(name as string, icon as string | null, feeds as NewFeed[])),
    board_update: ({ id, name, icon }) => {
      const board = this.board(id as string);
      board.name = checkName(name as string, 'board');
      if (icon) board.icon = icon as string;
      else delete board.icon;
      board.updatedAt = Date.now();
      return cloneBoard(board);
    },
    board_delete: ({ id }) => {
      const board = this.board(id as string);
      board.feeds.forEach((feed) => {
        this.dropStream(feed.id);
      });
      this.boards = this.boards.filter((b) => b.id !== id);
      return null;
    },
    boards_reorder: ({ ids }) => {
      (ids as string[]).forEach((id, position) => {
        this.board(id).position = position;
      });
      this.boards.sort((a, b) => a.position - b.position);
      return null;
    },

    feed_add: ({ boardId, feed }) => {
      const board = this.board(boardId as string);
      const created = this.makeFeed(board, this.checkFeed(feed as NewFeed), board.feeds.length);
      board.feeds.push(created);
      return { ...created };
    },
    feed_update: ({ id, feed }) => {
      const existing = this.feed(id as string);
      const checked = this.checkFeed(feed as NewFeed);
      const board = this.board(existing.boardId);
      const updated = this.makeFeed(board, checked, existing.position, existing.id);
      board.feeds = board.feeds.map((f) => (f.id === id ? updated : f));
      this.dropStream(existing.id);
      return { ...updated };
    },
    feed_remove: ({ id }) => {
      const feed = this.feed(id as string);
      const board = this.board(feed.boardId);
      board.feeds = board.feeds.filter((f) => f.id !== id);
      board.feeds.forEach((f, position) => (f.position = position));
      this.dropStream(feed.id);
      return null;
    },
    feeds_reorder: ({ boardId, ids }) => {
      const board = this.board(boardId as string);
      const order = ids as string[];
      board.feeds.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      board.feeds.forEach((f, position) => (f.position = position));
      return null;
    },
    feed_next: ({ feedId, want, refresh }) =>
      this.nextBatch(feedId as string, want as number, refresh as boolean),
    feed_reset_session: ({ feedId }) => {
      this.feed(feedId as string);
      return null;
    },
    feed_show_check: ({ feedId }) => {
      // The user solves the check and closes the window.
      this.verified.add(sessionKey(this.feed(feedId as string)));
      return true;
    },

    media_prefetch: () => null,
    media_cache_clear: () => {
      this.mediaCacheBytes = 0;
      return null;
    },

    watch_record: ({ report }) => {
      this.recordWatch(report as WatchReport);
      return null;
    },
    library_save: ({ itemKey, collectionId }) => {
      const item = this.recent.get(itemKey as string);
      if (!item) fail({ kind: 'notFound', what: 'item' });
      const collection = isNone(collectionId) ? DEFAULT_COLLECTION : (collectionId as string);
      if (!this.collections.some((c) => c.id === collection)) {
        fail({ kind: 'notFound', what: 'collection' });
      }
      if (!this.saves.some((e) => e.item.key === item.key && e.collectionId === collection)) {
        this.saves.unshift({ item, collectionId: collection, savedAt: Date.now() });
      }
      return null;
    },
    library_unsave: ({ itemKey, collectionId }) => {
      this.saves = this.saves.filter(
        (e) => e.item.key !== itemKey || (!isNone(collectionId) && e.collectionId !== collectionId),
      );
      return null;
    },
    library_list: ({ query }) => {
      const q = query as LibraryQuery;
      const entries = this.libraryEntries(isNone(q.collectionId) ? null : q.collectionId);
      const found = page(
        entries.filter((e) => matches(e.item, q.search)),
        q,
      );
      for (const entry of found) this.recent.set(entry.item.key, entry.item);
      return found;
    },
    history_list: ({ query }) => {
      const q = query as LibraryQuery;
      const found = page(
        this.history.filter((e) => matches(e.item, q.search)),
        q,
      ).map((e) => ({ ...e, saved: this.isSaved(e.item.key) }));
      for (const entry of found) this.recent.set(entry.item.key, entry.item);
      return found;
    },
    history_delete: ({ id }) => {
      this.history = this.history.filter((e) => e.id !== id);
      return null;
    },
    history_clear: ({ sinceMs }) => {
      this.history = isNone(sinceMs)
        ? []
        : this.history.filter((e) => e.watchedAt < (sinceMs as number));
      return null;
    },

    collections_list: () =>
      this.collections.map((c) => ({
        ...c,
        itemCount: this.saves.filter((e) => e.collectionId === c.id).length,
      })),
    collection_create: ({ name }) => {
      const collection: Collection = {
        id: uuid(),
        name: checkName(name as string, 'collection'),
        itemCount: 0,
        createdAt: Date.now(),
      };
      this.collections.push(collection);
      return collection;
    },
    collection_rename: ({ id, name }) => {
      const collection = this.collections.find((c) => c.id === id);
      if (!collection) fail({ kind: 'notFound', what: 'collection' });
      collection.name = checkName(name as string, 'collection');
      return null;
    },
    collection_delete: ({ id }) => {
      if (id === DEFAULT_COLLECTION) fail({ kind: 'invalid', message: 'cannot delete' });
      this.collections = this.collections.filter((c) => c.id !== id);
      this.saves = this.saves.filter((e) => e.collectionId !== id);
      return null;
    },

    accounts_list: () => this.accounts.map((a) => ({ ...a })),
    account_sign_in: ({ provider }) => ({ ...this.signIn(provider as ProviderId) }),
    account_reauthenticate: ({ id }) => {
      const account = this.account(id as string);
      account.status = 'active';
      return { ...account };
    },
    account_rename: ({ id, label }) => {
      const account = this.account(id as string);
      account.label = checkName(label as string, 'account');
      return { ...account };
    },
    account_remove: ({ id }) => {
      this.account(id as string);
      this.accounts = this.accounts.filter((a) => a.id !== id);
      for (const board of this.boards) {
        for (const feed of board.feeds) {
          if (feed.accountId === id) delete feed.accountId;
        }
      }
      return null;
    },

    settings_get: () => structuredClone(this.settings),
    settings_save: async ({ settings }) => {
      const titleBar = this.settings.titleBar;
      this.settings = structuredClone(settings as AppSettings);
      if (this.chrome && this.settings.titleBar !== titleBar) {
        await emit(EVENTS.windowChromeChanged, this.windowChrome());
      }
      return structuredClone(this.settings);
    },
    filters_list: () => [...this.filters],
    filter_add: ({ kind, value, provider }) => {
      const trimmed = (value as string).trim();
      if (!trimmed) fail({ kind: 'invalid', message: 'the filter needs a value' });
      const rule: FilterRule = {
        id: uuid(),
        kind: kind as FilterRuleKind,
        value: trimmed,
        ...(provider ? { provider: provider as ProviderId } : {}),
        createdAt: Date.now(),
      };
      this.filters.push(rule);
      return rule;
    },
    filter_remove: ({ id }) => {
      this.filters = this.filters.filter((f) => f.id !== id);
      return null;
    },

    usage_record: ({ startedAt, endedAt }) => {
      this.usage.push({ startedAt: startedAt as number, endedAt: endedAt as number });
      return null;
    },
    usage_stats: ({ days }) => sampleStats(days as number, this.screenTimeToday()),
    usage_today: () => this.screenTimeToday(),

    update_check: (): UpdateInfo | null => {
      if (this.update === undefined) fail({ kind: 'invalid', message: 'updates are off' });
      if (this.failUpdates) fail({ kind: 'internal', message: 'could not check for the update' });
      if (this.update === null) return null;
      return {
        version: this.update,
        currentVersion: '0.1.0',
        notes: this.updateNotes ?? releaseNotes(this.update),
        date: '2026-12-01T10:00:00Z',
      };
    },
    update_install: async () => {
      if (this.failUpdates) fail({ kind: 'internal', message: 'could not install the update' });
      const total = 24 * 1024 * 1024;
      // Like a real download: connecting first, then chunks of a known size.
      for (const downloaded of [total / 4, total / 2, total]) {
        await sleep(this.latencyMs);
        await emit(EVENTS.updateProgress, { downloaded, total } satisfies UpdateProgress);
      }
      return null;
    },
    app_restart: () => {
      this.restarts += 1;
      return null;
    },
    data_wipe: () => {
      const settings = this.settings;
      Object.assign(this, new MockBackend());
      this.settings = settings;
      return null;
    },
  };

  /** Usage recorded since local midnight. */
  private screenTimeToday(): number {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return this.usage
      .filter((u) => u.endedAt >= start.getTime())
      .reduce((sum, u) => sum + (u.endedAt - Math.max(u.startedAt, start.getTime())), 0);
  }

  private board(id: string): Board {
    return this.boards.find((b) => b.id === id) ?? fail({ kind: 'notFound', what: 'board' });
  }

  private feed(id: string): Feed {
    for (const board of this.boards) {
      const feed = board.feeds.find((f) => f.id === id);
      if (feed) return feed;
    }
    return fail({ kind: 'notFound', what: 'feed' });
  }

  private account(id: string): Account {
    return this.accounts.find((a) => a.id === id) ?? fail({ kind: 'notFound', what: 'account' });
  }

  private createBoard(name: string, icon: string | null, feeds: NewFeed[]): Board {
    const now = Date.now();
    const board: Board = {
      id: uuid(),
      name: checkName(name, 'board'),
      position: this.boards.length,
      feeds: [],
      createdAt: now,
      updatedAt: now,
      ...(icon ? { icon } : {}),
    };
    board.feeds = feeds.map((feed, position) =>
      this.makeFeed(board, this.checkFeed(feed), position),
    );
    this.boards.push(board);
    return board;
  }

  private makeFeed(board: Board, feed: NewFeed, position: number, id = uuid()): Feed {
    return {
      id,
      boardId: board.id,
      provider: feed.provider,
      source: feed.source,
      position,
      options: { ...feed.options },
      ...(feed.accountId ? { accountId: feed.accountId } : {}),
      ...(feed.title ? { title: feed.title } : {}),
    };
  }

  /** The same checks as the Rust backend's `check_feed`. */
  private checkFeed(feed: NewFeed): NewFeed {
    const provider = PROVIDERS.find((p) => p.id === feed.provider);
    if (!provider) fail({ kind: 'notFound', what: `provider ${feed.provider}` });
    const source = normalize(feed.source);
    if (
      (source.kind === 'hashtag' && !source.tag) ||
      (source.kind === 'creator' && !source.handle) ||
      (source.kind === 'search' && !source.query)
    ) {
      fail({ kind: 'invalid', message: 'the feed needs a hashtag, creator or search' });
    }
    const support = provider.sources.find((s) => s.kind === source.kind);
    if (!support) {
      fail({ kind: 'provider', error: { code: 'unsupported', sourceKind: source.kind } });
    }
    if (feed.accountId) {
      const account = this.account(feed.accountId);
      if (account.provider !== feed.provider) {
        fail({ kind: 'invalid', message: 'the account belongs to another provider' });
      }
    } else if (support.auth === 'required') {
      fail({ kind: 'provider', error: { code: 'authRequired' } });
    }
    if (!isValidLength(feed.options)) {
      fail({ kind: 'invalid', message: 'the shortest video cannot be longer than the longest' });
    }
    const title = feed.title?.trim();
    const { title: _omit, ...rest } = feed;
    return { ...rest, source, ...(title ? { title } : {}) };
  }

  private dropStream(feedId: string): void {
    this.streams.delete(feedId);
    for (const [key, owner] of this.owners) {
      if (owner === feedId) this.owners.delete(key);
    }
  }

  private async nextBatch(feedId: string, want: number, refresh: boolean): Promise<FeedBatch> {
    const feed = this.feed(feedId);
    if (feed.source.kind === 'hashtag' && feed.source.tag === 'slow') await sleep(1500);

    if (feed.source.kind === 'hashtag' && feed.source.tag === 'error') {
      fail({ kind: 'provider', error: { code: 'network', message: 'connection reset' } });
    }
    if (feed.source.kind === 'hashtag' && feed.source.tag === 'refused') {
      fail({ kind: 'provider', error: { code: 'refused', message: 'an empty reply' } });
    }
    if (
      feed.source.kind === 'hashtag' &&
      feed.source.tag === 'check' &&
      !this.verified.has(sessionKey(feed))
    ) {
      fail({
        kind: 'provider',
        error: { code: 'challenge', message: 'the page shows a verification check' },
      });
    }
    const account = feed.accountId ? this.account(feed.accountId) : undefined;
    if (account?.status === 'expired')
      fail({ kind: 'provider', error: { code: 'sessionExpired' } });
    const support = PROVIDERS.find((p) => p.id === feed.provider)?.sources.find(
      (s) => s.kind === feed.source.kind,
    );
    if (support?.auth === 'required' && !account) {
      fail({ kind: 'provider', error: { code: 'authRequired' } });
    }

    let stream = this.streams.get(feedId);
    if (!stream || refresh) {
      stream = { page: 0, delivered: new Set(), exhausted: false };
      this.streams.set(feedId, stream);
    }
    const empty = feed.source.kind === 'hashtag' && feed.source.tag === 'empty';
    const items: FeedItem[] = [];
    let hidden = 0;
    let pages = 0;
    const settings = this.settings.feed;
    while (items.length < Math.max(1, want) && !stream.exhausted && pages < 4) {
      const start = stream.page * PAGE_SIZE;
      const page = empty
        ? []
        : Array.from({ length: PAGE_SIZE }, (_, i) =>
            makeItem(feed.provider, feed.source, start + i),
          );
      stream.page += 1;
      pages += 1;
      if (page.length === 0 || stream.page >= 40) stream.exhausted = true;
      for (const item of page) {
        if (stream.delivered.has(item.key)) continue;
        stream.delivered.add(item.key);
        const owner = this.owners.get(item.key);
        if (
          this.isFiltered(item) ||
          outsideLength(item.durationMs, feed.options) ||
          (feed.options.hideWatched && this.history.some((e) => e.item.key === item.key)) ||
          (settings.dedupeAcrossFeeds && owner !== undefined && owner !== feedId)
        ) {
          hidden += 1;
          continue;
        }
        if (settings.dedupeAcrossFeeds) this.owners.set(item.key, feedId);
        this.recent.set(item.key, item);
        items.push(item);
      }
    }
    return {
      items,
      saved: items.filter((i) => this.isSaved(i.key)).map((i) => i.key),
      exhausted: stream.exhausted,
      hidden,
    };
  }

  private isFiltered(item: FeedItem): boolean {
    const settings = this.settings.feed;
    if (settings.hideSponsored && item.sponsored) return true;
    const caption = item.caption.toLowerCase();
    return this.filters.some((rule) => {
      const value = rule.value.toLowerCase().replace(/^[#@]/, '');
      switch (rule.kind) {
        case 'keyword':
          return caption.includes(value);
        case 'hashtag':
          return item.hashtags.some((tag) => tag.toLowerCase() === value);
        case 'creator':
          return (
            (isNone(rule.provider) || rule.provider === item.provider) &&
            item.author.handle.toLowerCase() === value
          );
      }
    });
  }

  private isSaved(key: string): boolean {
    return this.saves.some((e) => e.item.key === key);
  }

  /** Saved items, once each with all their collections, like `list_saved`. */
  private libraryEntries(collectionId: string | null): LibraryEntry[] {
    const byKey = new Map<string, LibraryEntry>();
    // Oldest save first, so `collections` keeps the order the items were saved in.
    for (const save of [...this.saves].reverse()) {
      const entry = byKey.get(save.item.key) ?? {
        item: save.item,
        collections: [],
        savedAt: 0,
      };
      entry.collections.push(save.collectionId);
      if (collectionId === null || save.collectionId === collectionId) {
        entry.savedAt = Math.max(entry.savedAt, save.savedAt);
      }
      byKey.set(save.item.key, entry);
    }
    return [...byKey.values()]
      .filter((e) => collectionId === null || e.collections.includes(collectionId))
      .sort((a, b) => b.savedAt - a.savedAt);
  }

  private recordWatch(report: WatchReport): void {
    if (!this.settings.privacy.recordHistory) return;
    if (report.feedId) {
      const feed = this.boards.flatMap((b) => b.feeds).find((f) => f.id === report.feedId);
      if (feed?.options.incognito) return;
    }
    const item = this.recent.get(report.itemKey);
    if (!item) return;
    this.history.unshift({
      id: this.historyId++,
      item,
      watchedAt: Date.now(),
      watchMs: report.watchMs,
      completed: report.completed,
    });
  }
}

interface Save {
  item: FeedItem;
  collectionId: string;
  savedAt: number;
}

const DAY_MS = 86_400_000;

export function newFeed(provider: ProviderId, source: NewFeed['source']): NewFeed {
  return { provider, source, options: { incognito: false, hideWatched: false } };
}

function normalize(source: NewFeed['source']): NewFeed['source'] {
  switch (source.kind) {
    case 'hashtag':
      return { kind: 'hashtag', tag: source.tag.trim().replace(/^#/, '').trim().toLowerCase() };
    case 'creator':
      return { kind: 'creator', handle: source.handle.trim().replace(/^@/, '').trim() };
    case 'search':
      return { kind: 'search', query: source.query.trim() };
    default:
      return source;
  }
}

function checkName(name: string, what: string): string {
  const trimmed = name.trim();
  if (!trimmed) fail({ kind: 'invalid', message: `the ${what} needs a name` });
  return trimmed.slice(0, 60);
}

function cloneBoard(board: Board): Board {
  return { ...board, feeds: board.feeds.map((f) => ({ ...f, options: { ...f.options } })) };
}

function matches(item: FeedItem, search: string | undefined): boolean {
  if (!search) return true;
  const needle = search.toLowerCase();
  return (
    item.caption.toLowerCase().includes(needle) ||
    item.author.handle.toLowerCase().includes(needle) ||
    item.author.displayName.toLowerCase().includes(needle)
  );
}

function page<T>(entries: T[], query: LibraryQuery): T[] {
  const limit = query.limit === 0 ? 50 : Math.min(query.limit, 500);
  return entries.slice(query.offset, query.offset + limit);
}

/** Plausible statistics for the wellbeing dashboard. */
/** How the sample watch time splits across TikTok, YouTube and Instagram. */
const SHARES = [0.5, 0.35, 0.15] as const;

/** Made-up statistics for earlier days; today is what was really recorded. */
export function sampleStats(days: number, todayMs: number): UsageStats {
  const next = random(hash(`stats:${days}`));
  const today = new Date();
  const list = Array.from({ length: days }, (_, i) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (days - 1 - i));
    const sample = Math.floor(next() * 90 * 60_000);
    const screenTimeMs = i === days - 1 ? todayMs : sample;
    return {
      date: localDateKey(date),
      screenTimeMs,
      watchMs: Math.floor(screenTimeMs * 0.8),
      items: Math.floor(screenTimeMs / 25_000),
    };
  });
  const totalWatch = list.reduce((sum, d) => sum + d.watchMs, 0);
  const totalItems = list.reduce((sum, d) => sum + d.items, 0);
  return {
    days: list,
    providers: (['tiktok', 'youtube', 'instagram'] as const).map((provider, i) => ({
      provider,
      watchMs: Math.floor(totalWatch * (SHARES[i] ?? 0)),
      items: Math.floor(totalItems * (SHARES[i] ?? 0)),
    })),
    topCreators: [
      { provider: 'tiktok', handle: 'slowmorning', displayName: 'Slow Morning', items: 42 },
      { provider: 'youtube', handle: 'tinykitchen', displayName: 'Tiny Kitchen', items: 31 },
      { provider: 'tiktok', handle: 'lofiloops', displayName: 'Lofi Loops', items: 18 },
    ],
    byHour: Array.from({ length: 24 }, (_, hour) =>
      Math.floor((hour >= 7 && hour <= 23 ? 1 : 0.1) * next() * 60),
    ),
    totalScreenTimeMs: list.reduce((sum, d) => sum + d.screenTimeMs, 0),
    totalWatchMs: totalWatch,
    totalItems,
  };
}

/** Release notes the way GitHub writes them for a release. */
function releaseNotes(version: string): string {
  const repository = 'https://github.com/DavidNiessen/doomscroll';
  return [
    '## What’s Changed',
    '',
    `* fix(providers): load TikTok feeds again by @someone in ${repository}/pull/41`,
    `* perf(app): start **twice as fast** by @someone in ${repository}/pull/42`,
    '',
    `**Full Changelog**: ${repository}/compare/v0.1.0...v${version}`,
  ].join('\n');
}
