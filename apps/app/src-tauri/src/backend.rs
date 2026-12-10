//! The application's behaviour behind the Tauri commands.
//!
//! [`Backend`] owns the database, the providers, the feed streams and the
//! media proxy, and implements everything the UI can ask for. It does not
//! depend on Tauri: sessions come from a [`SessionSource`] and change
//! notifications go to [`Events`], so it runs in tests with fakes.

use std::collections::HashMap;
use std::num::NonZeroUsize;
use std::sync::{Arc, Mutex, PoisonError};

use doomscroll_core::engine::{BatchContext, FeedConfig, FeedStream, SeenIndex, SharedSeen};
use doomscroll_core::filter::{FilterRule, FilterRuleKind, FilterSet};
use doomscroll_core::model::FeedItem;
use doomscroll_core::provider::{AuthRequirement, Provider, ProviderDescriptor};
use doomscroll_core::storage::{
    Account, AccountStatus, AppSettings, Board, Collection, Database, Feed, FeedOptions,
    HistoryEntry, LibraryEntry, LibraryQuery, NewFeed, UsageStats, WatchEvent,
};
use doomscroll_core::{
    AccountId, BoardId, CollectionId, FeedId, ItemKey, ProviderError, ProviderId, StorageError,
    now_ms,
};
use doomscroll_media::{MediaContext, MediaProxy, Registration};
use lru::LruCache;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::{CommandError, CommandResult};
use crate::present::Presenter;
use crate::sessions::{SessionSource, locale};

/// Most items one batch may ask for.
const MAX_BATCH: usize = 30;
/// Provider pages fetched at most for one batch.
const MAX_PAGES: usize = 4;
/// Feed items remembered so the UI can refer to them by key.
const RECENT_ITEMS: usize = 4096;
/// Bytes prefetched per upcoming video: enough for the first seconds.
pub const PREFETCH_BYTES: u64 = 1024 * 1024;
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// Notifications the UI must hear about.
pub trait Events: Send + Sync {
    /// An account was added, removed, renamed or changed status.
    fn accounts_changed(&self);
}

/// The next items of a feed, ready to display.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FeedBatch {
    pub items: Vec<FeedItem>,
    /// Keys of `items` that are in the library.
    pub saved: Vec<ItemKey>,
    /// The feed has no more items.
    pub exhausted: bool,
    /// Items hidden by filters, already-watched or duplicate rules.
    pub hidden: u32,
}

/// The UI reports that an item was watched.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WatchReport {
    pub item_key: ItemKey,
    #[ts(optional)]
    #[serde(default)]
    pub feed_id: Option<FeedId>,
    #[ts(optional)]
    #[serde(default)]
    pub board_id: Option<BoardId>,
    #[ts(type = "number")]
    pub watch_ms: u64,
    pub completed: bool,
}

/// See the module documentation.
pub struct Backend {
    db: Arc<Database>,
    providers: HashMap<ProviderId, Arc<dyn Provider>>,
    sessions: Arc<dyn SessionSource>,
    media: Arc<MediaProxy>,
    /// Logged-out media contexts, for stored library and history items.
    stored_media: HashMap<ProviderId, Arc<MediaContext>>,
    recent: Mutex<LruCache<ItemKey, FeedItem>>,
    streams: Mutex<HashMap<FeedId, Arc<tokio::sync::Mutex<FeedStream>>>>,
    shared: SharedSeen,
    events: Arc<dyn Events>,
}

impl std::fmt::Debug for Backend {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Backend").finish_non_exhaustive()
    }
}

impl Backend {
    pub fn new(
        db: Arc<Database>,
        providers: Vec<Arc<dyn Provider>>,
        sessions: Arc<dyn SessionSource>,
        media: Arc<MediaProxy>,
        events: Arc<dyn Events>,
    ) -> Result<Self, CommandError> {
        let mut stored_media = HashMap::new();
        for provider in &providers {
            let context = MediaContext::new(provider.descriptor().media.clone(), None, None)?;
            stored_media.insert(provider.id(), Arc::new(context));
        }
        Ok(Self {
            db,
            providers: providers
                .into_iter()
                .map(|provider| (provider.id(), provider))
                .collect(),
            sessions,
            media,
            stored_media,
            recent: Mutex::new(LruCache::new(
                NonZeroUsize::new(RECENT_ITEMS).unwrap_or(NonZeroUsize::MIN),
            )),
            streams: Mutex::new(HashMap::new()),
            shared: SharedSeen::default(),
            events,
        })
    }

    pub fn media(&self) -> &Arc<MediaProxy> {
        &self.media
    }

    /// Runs a database call off the async runtime's worker threads.
    async fn db<T, F>(&self, call: F) -> CommandResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&Database) -> Result<T, StorageError> + Send + 'static,
    {
        let db = Arc::clone(&self.db);
        tokio::task::spawn_blocking(move || call(&db))
            .await
            .map_err(|error| CommandError::internal(error.to_string()))?
            .map_err(CommandError::from)
    }

    fn provider(&self, id: ProviderId) -> CommandResult<&Arc<dyn Provider>> {
        self.providers
            .get(&id)
            .ok_or_else(|| CommandError::NotFound {
                what: format!("provider {id}"),
            })
    }

    // ---- Providers -------------------------------------------------------

    pub fn providers(&self) -> Vec<ProviderDescriptor> {
        ProviderId::ALL
            .iter()
            .filter_map(|id| self.providers.get(id))
            .map(|provider| provider.descriptor().clone())
            .collect()
    }

    // ---- Boards and feeds ------------------------------------------------

    pub async fn boards(&self) -> CommandResult<Vec<Board>> {
        self.db(Database::list_boards).await
    }

    pub async fn create_board(
        &self,
        name: String,
        icon: Option<String>,
        feeds: Vec<NewFeed>,
    ) -> CommandResult<Board> {
        let name = board_name(&name)?;
        let mut checked = Vec::with_capacity(feeds.len());
        for feed in feeds {
            checked.push(self.check_feed(feed).await?);
        }
        self.db(move |db| db.create_board(&name, icon.as_deref(), &checked))
            .await
    }

    pub async fn update_board(
        &self,
        id: BoardId,
        name: String,
        icon: Option<String>,
    ) -> CommandResult<Board> {
        let name = board_name(&name)?;
        self.db(move |db| db.update_board(id, &name, icon.as_deref()))
            .await
    }

    pub async fn delete_board(&self, id: BoardId) -> CommandResult<()> {
        let board = self.db(move |db| db.get_board(id)).await?;
        self.db(move |db| db.delete_board(id)).await?;
        for feed in &board.feeds {
            self.drop_stream(feed.id);
        }
        Ok(())
    }

    pub async fn reorder_boards(&self, ids: Vec<BoardId>) -> CommandResult<()> {
        self.db(move |db| db.reorder_boards(&ids)).await
    }

    pub async fn add_feed(&self, board: BoardId, feed: NewFeed) -> CommandResult<Feed> {
        let feed = self.check_feed(feed).await?;
        self.db(move |db| db.add_feed(board, &feed)).await
    }

    pub async fn update_feed(&self, id: FeedId, feed: NewFeed) -> CommandResult<Feed> {
        let feed = self.check_feed(feed).await?;
        let updated = self.db(move |db| db.update_feed(id, &feed)).await?;
        self.drop_stream(id);
        Ok(updated)
    }

    pub async fn remove_feed(&self, id: FeedId) -> CommandResult<()> {
        self.db(move |db| db.remove_feed(id)).await?;
        self.drop_stream(id);
        Ok(())
    }

    pub async fn reorder_feeds(&self, board: BoardId, ids: Vec<FeedId>) -> CommandResult<()> {
        self.db(move |db| db.reorder_feeds(board, &ids)).await
    }

    /// Normalizes a feed definition and rejects ones that cannot work.
    async fn check_feed(&self, mut feed: NewFeed) -> CommandResult<NewFeed> {
        let provider = self.provider(feed.provider)?;
        feed.source = feed.source.normalized();
        if !feed.source.is_valid() {
            return Err(CommandError::invalid(
                "the feed needs a hashtag, creator or search",
            ));
        }
        let support = provider
            .descriptor()
            .support_for(feed.source.kind())
            .ok_or(ProviderError::Unsupported {
                source_kind: feed.source.kind(),
            })?;
        if let Some(account_id) = feed.account_id {
            let account = self.db(move |db| db.get_account(account_id)).await?;
            if account.provider != feed.provider {
                return Err(CommandError::invalid(
                    "the account belongs to another provider",
                ));
            }
        } else if support.auth == AuthRequirement::Required {
            return Err(ProviderError::AuthRequired.into());
        }
        if !feed.options.has_valid_durations() {
            return Err(CommandError::invalid(
                "the shortest video cannot be longer than the longest",
            ));
        }
        feed.title = feed
            .title
            .map(|title| title.trim().to_owned())
            .filter(|title| !title.is_empty());
        Ok(feed)
    }

    fn drop_stream(&self, id: FeedId) {
        self.streams
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&id);
        self.shared.release(id);
    }

    /// The stream for `config`, replaced if the feed was edited.
    fn stream(&self, config: FeedConfig) -> Arc<tokio::sync::Mutex<FeedStream>> {
        let mut streams = self.streams.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(stream) = streams.get(&config.id) {
            // `try_lock` only fails while a batch is loading, and then the
            // stream is in use and current.
            let current = stream
                .try_lock()
                .map_or(true, |stream| *stream.config() == config);
            if current {
                return Arc::clone(stream);
            }
        }
        let stream = Arc::new(tokio::sync::Mutex::new(FeedStream::new(config.clone())));
        streams.insert(config.id, Arc::clone(&stream));
        stream
    }

    // ---- Feed loading ----------------------------------------------------

    /// Loads the next items of a feed. `refresh` starts it over.
    pub async fn next_batch(
        &self,
        feed_id: FeedId,
        want: usize,
        refresh: bool,
    ) -> CommandResult<FeedBatch> {
        let feed = self.db(move |db| db.get_feed(feed_id)).await?;
        let provider = Arc::clone(self.provider(feed.provider)?);
        let account = match feed.account_id {
            Some(id) => Some(self.db(move |db| db.get_account(id)).await?),
            None => None,
        };
        let (settings, rules) = self
            .db(|db| Ok((db.settings()?, db.list_filter_rules()?)))
            .await?;
        let filters = filter_set(&settings, &feed.options, &rules);

        let live = match self.sessions.session(&provider, account.as_ref()).await {
            Ok(live) => live,
            Err(error) => return Err(self.provider_failed(&feed, account.as_ref(), error).await),
        };
        let stream = self.stream(FeedConfig {
            id: feed.id,
            provider: feed.provider,
            source: feed.source.clone(),
            signed_in: account.is_some(),
        });
        let mut stream = stream.lock().await;
        if refresh {
            stream.reset();
        }
        let seen = DbSeen(&self.db);
        let context = BatchContext {
            filters: &filters,
            seen: feed.options.hide_watched.then_some(&seen as &dyn SeenIndex),
            shared: settings.feed.dedupe_across_feeds.then_some(&self.shared),
            want: want.clamp(1, MAX_BATCH),
            max_pages: MAX_PAGES,
        };
        let batch = match stream
            .next_batch(provider.as_ref(), &live.session, context)
            .await
        {
            Ok(batch) => batch,
            Err(error) => return Err(self.provider_failed(&feed, account.as_ref(), error).await),
        };
        drop(stream);

        if let Some(account) = &account {
            self.account_worked(account).await;
        }
        {
            let mut recent = self.recent.lock().unwrap_or_else(PoisonError::into_inner);
            for item in &batch.items {
                recent.put(item.key.clone(), item.clone());
            }
        }
        let keys: Vec<ItemKey> = batch.items.iter().map(|item| item.key.clone()).collect();
        let saved = self.db(move |db| db.saved_keys(&keys)).await?;

        let presenter = Presenter {
            proxy: &self.media,
            context: &live.media,
            quality: settings.playback.quality,
            registration: Registration::Replace,
        };
        let items: Vec<FeedItem> = batch
            .items
            .iter()
            .map(|item| presenter.present(item))
            .collect();
        Ok(FeedBatch {
            saved: items
                .iter()
                .filter(|item| saved.contains(&item.key))
                .map(|item| item.key.clone())
                .collect(),
            items,
            exhausted: batch.exhausted,
            hidden: u32::try_from(batch.filtered.len()).unwrap_or(u32::MAX),
        })
    }

    /// Reacts to a provider failure and turns it into the command's error.
    async fn provider_failed(
        &self,
        feed: &Feed,
        account: Option<&Account>,
        error: ProviderError,
    ) -> CommandError {
        tracing::warn!(provider = %feed.provider, %error, "feed failed to load");
        let account_id = account.map(|account| account.id);
        match &error {
            // The page crashed or closed, or the provider stopped trusting
            // it; the next attempt opens a new one. A page showing a check
            // is kept, so the user can solve it there (`show_feed_check`).
            ProviderError::Bridge { .. } | ProviderError::Refused { .. } => {
                self.sessions.invalidate(feed.provider, account_id);
            }
            ProviderError::SessionExpired => {
                self.sessions.invalidate(feed.provider, account_id);
                if let Some(id) = account_id {
                    let marked = self
                        .db(move |db| db.set_account_status(id, AccountStatus::Expired))
                        .await;
                    if marked.is_ok() {
                        self.events.accounts_changed();
                    }
                }
            }
            _ => {}
        }
        error.into()
    }

    /// Makes the feed's next load open a fresh provider page, for example
    /// when the user tries again instead of solving a check.
    pub async fn reset_feed_session(&self, feed_id: FeedId) -> CommandResult<()> {
        let feed = self.db(move |db| db.get_feed(feed_id)).await?;
        self.sessions.invalidate(feed.provider, feed.account_id);
        Ok(())
    }

    /// Shows the feed's hidden provider page in a window titled `title`, so
    /// the user can solve the check it shows, and returns once they close
    /// it. `false` when no page is open (the next load opens one).
    pub async fn show_feed_check(&self, feed_id: FeedId, title: String) -> CommandResult<bool> {
        let feed = self.db(move |db| db.get_feed(feed_id)).await?;
        self.sessions
            .show_page(feed.provider, feed.account_id, &title)
            .await
            .map_err(Into::into)
    }

    /// Records that an account works, reviving it if it was marked expired.
    async fn account_worked(&self, account: &Account) {
        let id = account.id;
        let expired = account.status == AccountStatus::Expired;
        let result = self
            .db(move |db| {
                db.touch_account(id)?;
                if expired {
                    db.set_account_status(id, AccountStatus::Active)?;
                }
                Ok(())
            })
            .await;
        if expired && result.is_ok() {
            self.events.accounts_changed();
        }
    }

    /// Downloads the start of each media URL so it plays without waiting.
    ///
    /// Returns at once. The downloads run on Tauri's async runtime, not
    /// the caller's: synchronous commands such as `media_prefetch` are
    /// called on the main thread (from the webview's request handler on
    /// Windows), where no Tokio runtime is running.
    pub fn prefetch(&self, urls: &[String]) {
        for url in urls {
            let Some(token) = url.rsplit('/').next().filter(|token| !token.is_empty()) else {
                continue;
            };
            let media = Arc::clone(&self.media);
            let token = token.to_owned();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = media.prefetch(&token, PREFETCH_BYTES).await {
                    tracing::debug!(%error, "prefetch failed");
                }
            });
        }
    }

    // ---- Watch history and library -----------------------------------------

    /// Adds a watched item to the history, unless history is off or the
    /// feed is incognito.
    pub async fn record_watch(&self, report: WatchReport) -> CommandResult<()> {
        let settings = self.db(Database::settings).await?;
        if !settings.privacy.record_history {
            return Ok(());
        }
        if let Some(feed_id) = report.feed_id {
            match self.db(move |db| db.get_feed(feed_id)).await {
                Ok(feed) if feed.options.incognito => return Ok(()),
                Ok(_) | Err(CommandError::NotFound { .. }) => {}
                Err(error) => return Err(error),
            }
        }
        let Some(item) = self.recent_item(&report.item_key) else {
            tracing::debug!(item = %report.item_key, "ignoring a watch of an unknown item");
            return Ok(());
        };
        let event = WatchEvent {
            item,
            feed_id: report.feed_id,
            board_id: report.board_id,
            watch_ms: report.watch_ms,
            completed: report.completed,
        };
        self.db(move |db| db.record_watch(&event)).await
    }

    fn recent_item(&self, key: &ItemKey) -> Option<FeedItem> {
        self.recent
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(key)
            .cloned()
    }

    pub async fn save_item(
        &self,
        key: ItemKey,
        collection: Option<CollectionId>,
    ) -> CommandResult<()> {
        let item = self
            .recent_item(&key)
            .ok_or_else(|| CommandError::NotFound {
                what: "item".into(),
            })?;
        self.db(move |db| db.save_item(&item, collection)).await
    }

    pub async fn unsave_item(
        &self,
        key: ItemKey,
        collection: Option<CollectionId>,
    ) -> CommandResult<()> {
        self.db(move |db| db.unsave_item(&key, collection)).await
    }

    pub async fn saved(&self, query: LibraryQuery) -> CommandResult<Vec<LibraryEntry>> {
        let quality = self.db(Database::settings).await?.playback.quality;
        let mut entries = self.db(move |db| db.list_saved(&query)).await?;
        for entry in &mut entries {
            entry.item = self.present_stored(&entry.item, quality);
        }
        Ok(entries)
    }

    pub async fn history(&self, query: LibraryQuery) -> CommandResult<Vec<HistoryEntry>> {
        let quality = self.db(Database::settings).await?.playback.quality;
        let mut entries = self.db(move |db| db.list_history(&query)).await?;
        for entry in &mut entries {
            entry.item = self.present_stored(&entry.item, quality);
        }
        Ok(entries)
    }

    /// Presents a stored item. Its links may have expired, but media still
    /// in the disk cache plays; a live registration is never replaced.
    fn present_stored(
        &self,
        item: &FeedItem,
        quality: doomscroll_core::storage::VideoQuality,
    ) -> FeedItem {
        let Some(context) = self.stored_media.get(&item.provider) else {
            return item.clone();
        };
        self.recent
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .put(item.key.clone(), item.clone());
        Presenter {
            proxy: &self.media,
            context,
            quality,
            registration: Registration::KeepExisting,
        }
        .present(item)
    }

    pub async fn delete_history_entry(&self, id: i64) -> CommandResult<()> {
        self.db(move |db| db.delete_history_entry(id)).await
    }

    /// Deletes the views since `since_ms`, or the whole history.
    pub async fn clear_history(&self, since_ms: Option<i64>) -> CommandResult<()> {
        self.db(move |db| db.clear_history(since_ms)).await
    }

    pub async fn collections(&self) -> CommandResult<Vec<Collection>> {
        self.db(Database::list_collections).await
    }

    pub async fn create_collection(&self, name: String) -> CommandResult<Collection> {
        let name = collection_name(&name)?;
        self.db(move |db| db.create_collection(&name)).await
    }

    pub async fn rename_collection(&self, id: CollectionId, name: String) -> CommandResult<()> {
        let name = collection_name(&name)?;
        self.db(move |db| db.rename_collection(id, &name)).await
    }

    pub async fn delete_collection(&self, id: CollectionId) -> CommandResult<()> {
        self.db(move |db| db.delete_collection(id)).await
    }

    // ---- Accounts --------------------------------------------------------

    pub async fn accounts(&self) -> CommandResult<Vec<Account>> {
        self.db(Database::list_accounts).await
    }

    pub async fn account(&self, id: AccountId) -> CommandResult<Account> {
        self.db(move |db| db.get_account(id)).await
    }

    pub async fn rename_account(&self, id: AccountId, label: String) -> CommandResult<Account> {
        let label = label.trim().to_owned();
        if label.is_empty() {
            return Err(CommandError::invalid("the account needs a name"));
        }
        let account = self.db(move |db| db.rename_account(id, &label)).await?;
        self.events.accounts_changed();
        Ok(account)
    }

    /// Stores a newly signed-in account, named after its provider.
    pub async fn add_account(&self, id: AccountId, provider: ProviderId) -> CommandResult<Account> {
        let account = self
            .db(move |db| {
                let existing = db
                    .list_accounts()?
                    .iter()
                    .filter(|account| account.provider == provider)
                    .count();
                let label = if existing == 0 {
                    provider.display_name().to_owned()
                } else {
                    format!("{} {}", provider.display_name(), existing + 1)
                };
                db.create_account(doomscroll_core::storage::NewAccount {
                    id,
                    provider,
                    label,
                    handle: None,
                    avatar_url: None,
                })
            })
            .await?;
        self.events.accounts_changed();
        Ok(account)
    }

    /// An account signed in again: its old session must not be reused.
    pub async fn account_renewed(&self, account: &Account) -> CommandResult<Account> {
        self.sessions.invalidate(account.provider, Some(account.id));
        self.streams_for_account(account.id).await;
        let id = account.id;
        let account = self
            .db(move |db| db.set_account_status(id, AccountStatus::Active))
            .await?;
        self.events.accounts_changed();
        Ok(account)
    }

    /// Deletes an account. Its feeds continue logged out.
    pub async fn remove_account(&self, account: &Account) -> CommandResult<()> {
        self.sessions.invalidate(account.provider, Some(account.id));
        self.streams_for_account(account.id).await;
        let id = account.id;
        self.db(move |db| db.delete_account(id)).await?;
        self.events.accounts_changed();
        Ok(())
    }

    /// Drops the streams of feeds that use `account`, so they restart with
    /// the account's new state.
    async fn streams_for_account(&self, account: AccountId) {
        let Ok(boards) = self.boards().await else {
            return;
        };
        for feed in boards.iter().flat_map(|board| &board.feeds) {
            if feed.account_id == Some(account) {
                self.drop_stream(feed.id);
            }
        }
    }

    // ---- Settings, filters and statistics ----------------------------------

    pub async fn settings(&self) -> CommandResult<AppSettings> {
        self.db(Database::settings).await
    }

    /// Saves settings and applies the ones that take effect immediately.
    pub async fn save_settings(&self, settings: AppSettings) -> CommandResult<AppSettings> {
        let previous = self.settings().await?;
        let saved = settings.clone();
        self.db(move |db| db.save_settings(&saved)).await?;

        if previous.media.cache_size_mb != settings.media.cache_size_mb {
            self.media
                .set_cache_capacity(cache_capacity(&settings))
                .await;
        }
        if previous.language != settings.language {
            self.sessions
                .set_locale(locale(settings.language.as_deref()));
            self.sessions.invalidate_all();
        }
        if previous.feed != settings.feed {
            // Filters apply to batches still to come; streams keep going.
            self.shared.clear();
        }
        if previous.privacy.history_retention_days != settings.privacy.history_retention_days {
            self.prune_history().await?;
        }
        Ok(settings)
    }

    /// Deletes history older than the retention setting.
    pub async fn prune_history(&self) -> CommandResult<()> {
        let settings = self.settings().await?;
        if let Some(days) = settings.privacy.history_retention_days {
            let before = now_ms() - i64::from(days) * DAY_MS;
            self.db(move |db| db.prune_history(before)).await?;
        }
        Ok(())
    }

    pub async fn filter_rules(&self) -> CommandResult<Vec<FilterRule>> {
        self.db(Database::list_filter_rules).await
    }

    pub async fn add_filter_rule(
        &self,
        kind: FilterRuleKind,
        value: String,
        provider: Option<ProviderId>,
    ) -> CommandResult<FilterRule> {
        let value = value.trim().to_owned();
        if value.is_empty() {
            return Err(CommandError::invalid("the filter needs a value"));
        }
        self.db(move |db| db.add_filter_rule(kind, &value, provider))
            .await
    }

    pub async fn remove_filter_rule(&self, id: String) -> CommandResult<()> {
        self.db(move |db| db.remove_filter_rule(&id)).await
    }

    pub async fn record_usage(
        &self,
        started_at: i64,
        ended_at: i64,
        board: Option<BoardId>,
    ) -> CommandResult<()> {
        self.db(move |db| db.record_usage(started_at, ended_at, board))
            .await
    }

    pub async fn usage_stats(
        &self,
        days: u32,
        utc_offset_minutes: i32,
    ) -> CommandResult<UsageStats> {
        self.db(move |db| db.usage_stats(days.clamp(1, 365), utc_offset_minutes))
            .await
    }

    pub async fn screen_time_today(&self, utc_offset_minutes: i32) -> CommandResult<u64> {
        self.db(move |db| db.screen_time_today(utc_offset_minutes))
            .await
    }

    // ---- Data ------------------------------------------------------------

    /// Deletes all user data: boards, accounts, library, history, statistics
    /// and cached media. Returns the accounts that existed, whose sign-in
    /// profiles the caller must delete.
    pub async fn wipe(&self) -> CommandResult<Vec<Account>> {
        let accounts = self.accounts().await?;
        self.db(Database::wipe_user_data).await?;
        self.sessions.invalidate_all();
        self.streams
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
        self.recent
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
        self.shared.clear();
        if let Err(error) = self.media.clear_cache().await {
            tracing::warn!(%error, "could not clear the media cache");
        }
        self.events.accounts_changed();
        Ok(accounts)
    }
}

/// The media cache size limit from the settings.
pub fn cache_capacity(settings: &AppSettings) -> u64 {
    u64::from(settings.media.cache_size_mb.max(64)) * 1024 * 1024
}

/// The rules one feed's items must pass: the filter rules and settings that
/// apply to every feed, and the feed's own.
fn filter_set(settings: &AppSettings, options: &FeedOptions, rules: &[FilterRule]) -> FilterSet {
    let mut filters = FilterSet::from_rules(rules);
    filters.hide_sponsored = settings.feed.hide_sponsored;
    (filters.min_duration_ms, filters.max_duration_ms) = options.duration_bounds_ms();
    filters
}

fn board_name(name: &str) -> CommandResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(CommandError::invalid("the board needs a name"));
    }
    Ok(name.chars().take(60).collect())
}

fn collection_name(name: &str) -> CommandResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(CommandError::invalid("the collection needs a name"));
    }
    Ok(name.chars().take(60).collect())
}

/// Watch history as the engine's "already seen" index.
struct DbSeen<'a>(&'a Database);

impl SeenIndex for DbSeen<'_> {
    fn has_seen(&self, key: &ItemKey) -> bool {
        self.0.has_watched(key).unwrap_or(false)
    }
}

#[cfg(test)]
mod tests;
