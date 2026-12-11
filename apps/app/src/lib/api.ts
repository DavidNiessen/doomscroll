/**
 * Typed wrappers around every backend command. Argument names are the
 * camelCase forms of the Rust parameters; Tauri converts them.
 */
import type { Account } from './bindings/Account';
import type { AccountId } from './bindings/AccountId';
import type { AppInfo } from './bindings/AppInfo';
import type { AppSettings } from './bindings/AppSettings';
import type { Board } from './bindings/Board';
import type { BoardId } from './bindings/BoardId';
import type { Collection } from './bindings/Collection';
import type { CollectionId } from './bindings/CollectionId';
import type { Feed } from './bindings/Feed';
import type { FeedBatch } from './bindings/FeedBatch';
import type { FeedId } from './bindings/FeedId';
import type { FilterRule } from './bindings/FilterRule';
import type { FilterRuleKind } from './bindings/FilterRuleKind';
import type { HistoryEntry } from './bindings/HistoryEntry';
import type { ItemKey } from './bindings/ItemKey';
import type { LibraryEntry } from './bindings/LibraryEntry';
import type { LibraryQuery } from './bindings/LibraryQuery';
import type { NewFeed } from './bindings/NewFeed';
import type { ProviderDescriptor } from './bindings/ProviderDescriptor';
import type { ProviderId } from './bindings/ProviderId';
import type { UpdateInfo } from './bindings/UpdateInfo';
import type { UsageStats } from './bindings/UsageStats';
import type { WatchReport } from './bindings/WatchReport';
import type { WindowChrome } from './bindings/WindowChrome';
import { invoke } from './ipc';

/** Minutes to add to UTC for local time (the opposite sign of `getTimezoneOffset`). */
export function utcOffsetMinutes(date = new Date()): number {
  return -date.getTimezoneOffset();
}

export const api = {
  appInfo: () => invoke<AppInfo>('app_info'),
  providers: () => invoke<ProviderDescriptor[]>('providers'),
  openInBrowser: (url: string) => invoke<null>('open_in_browser', { url }),
  /** Where the app serves the YouTube embed page, e.g. `http://127.0.0.1:49152/embed/`. */
  embedPageUrl: () => invoke<string>('embed_page_url'),

  boards: {
    list: () => invoke<Board[]>('boards_list'),
    create: (name: string, icon: string | null, feeds: NewFeed[]) =>
      invoke<Board>('board_create', { name, icon, feeds }),
    update: (id: BoardId, name: string, icon: string | null) =>
      invoke<Board>('board_update', { id, name, icon }),
    remove: (id: BoardId) => invoke<null>('board_delete', { id }),
    reorder: (ids: BoardId[]) => invoke<null>('boards_reorder', { ids }),
  },

  feeds: {
    add: (boardId: BoardId, feed: NewFeed) => invoke<Feed>('feed_add', { boardId, feed }),
    update: (id: FeedId, feed: NewFeed) => invoke<Feed>('feed_update', { id, feed }),
    remove: (id: FeedId) => invoke<null>('feed_remove', { id }),
    reorder: (boardId: BoardId, ids: FeedId[]) => invoke<null>('feeds_reorder', { boardId, ids }),
    next: (feedId: FeedId, want: number, refresh: boolean) =>
      invoke<FeedBatch>('feed_next', { feedId, want, refresh }),
    /** Makes the feed's next load open a fresh provider page. */
    resetSession: (feedId: FeedId) => invoke<null>('feed_reset_session', { feedId }),
    /**
     * Shows the feed's hidden provider page in a window titled `title` and
     * resolves once the user closes it; `false` when no page was open.
     */
    showCheck: (feedId: FeedId, title: string) =>
      invoke<boolean>('feed_show_check', { feedId, title }),
  },

  media: {
    prefetch: (urls: string[]) => invoke<null>('media_prefetch', { urls }),
    clearCache: () => invoke<null>('media_cache_clear'),
  },

  watch: {
    record: (report: WatchReport) => invoke<null>('watch_record', { report }),
  },

  library: {
    save: (itemKey: ItemKey, collectionId: CollectionId | null = null) =>
      invoke<null>('library_save', { itemKey, collectionId }),
    unsave: (itemKey: ItemKey, collectionId: CollectionId | null = null) =>
      invoke<null>('library_unsave', { itemKey, collectionId }),
    list: (query: LibraryQuery) => invoke<LibraryEntry[]>('library_list', { query }),
  },

  history: {
    list: (query: LibraryQuery) => invoke<HistoryEntry[]>('history_list', { query }),
    remove: (id: number) => invoke<null>('history_delete', { id }),
    /** Deletes the views since `sinceMs` (e.g. the last hour), or all of them. */
    clear: (sinceMs: number | null = null) => invoke<null>('history_clear', { sinceMs }),
  },

  collections: {
    list: () => invoke<Collection[]>('collections_list'),
    create: (name: string) => invoke<Collection>('collection_create', { name }),
    rename: (id: CollectionId, name: string) => invoke<null>('collection_rename', { id, name }),
    remove: (id: CollectionId) => invoke<null>('collection_delete', { id }),
  },

  accounts: {
    list: () => invoke<Account[]>('accounts_list'),
    signIn: (provider: ProviderId) => invoke<Account | null>('account_sign_in', { provider }),
    reauthenticate: (id: AccountId) => invoke<Account | null>('account_reauthenticate', { id }),
    rename: (id: AccountId, label: string) => invoke<Account>('account_rename', { id, label }),
    remove: (id: AccountId) => invoke<null>('account_remove', { id }),
  },

  settings: {
    get: () => invoke<AppSettings>('settings_get'),
    save: (settings: AppSettings) => invoke<AppSettings>('settings_save', { settings }),
  },

  filters: {
    list: () => invoke<FilterRule[]>('filters_list'),
    add: (kind: FilterRuleKind, value: string, provider: ProviderId | null = null) =>
      invoke<FilterRule>('filter_add', { kind, value, provider }),
    remove: (id: string) => invoke<null>('filter_remove', { id }),
  },

  usage: {
    record: (startedAt: number, endedAt: number, boardId: BoardId | null) =>
      invoke<null>('usage_record', { startedAt, endedAt, boardId }),
    stats: (days: number) =>
      invoke<UsageStats>('usage_stats', { days, utcOffsetMinutes: utcOffsetMinutes() }),
    today: () => invoke<number>('usage_today', { utcOffsetMinutes: utcOffsetMinutes() }),
  },

  data: {
    wipe: () => invoke<null>('data_wipe'),
  },

  updates: {
    /** A newer version, or `null` when this one is the latest. */
    check: () => invoke<UpdateInfo | null>('update_check'),
    /** Installs what the last check found; reports `EVENTS.updateProgress`. */
    install: () => invoke<null>('update_install'),
    restart: () => invoke<null>('app_restart'),
  },

  window: {
    /** The title bar the app draws; `EVENTS.windowChromeChanged` reports changes. */
    chrome: () => invoke<WindowChrome>('window_chrome'),
    /** Opens the Windows window menu at a point of the window, in CSS pixels. */
    systemMenu: (x: number, y: number) => invoke<null>('window_system_menu', { x, y }),
  },
} as const;

/** Events the backend emits. */
export const EVENTS = {
  accountsChanged: 'accounts-changed',
  /** An `UpdateProgress` while an update downloads. */
  updateProgress: 'update-progress',
  /** The new `WindowChrome`, when the title bar changed. */
  windowChromeChanged: 'window-chrome-changed',
} as const;
