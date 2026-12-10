//! The commands the UI invokes. Each is a thin wrapper around [`Backend`];
//! the ones that need windows (sign-in, opening links) live here.

use doomscroll_core::filter::{FilterRule, FilterRuleKind};
use doomscroll_core::provider::ProviderDescriptor;
use doomscroll_core::storage::{
    Account, AppSettings, Board, Collection, Feed, HistoryEntry, LibraryEntry, LibraryQuery,
    NewFeed, UsageStats,
};
use doomscroll_core::{AccountId, BoardId, CollectionId, FeedId, ItemKey, ProviderId};
use serde::Serialize;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_webbridge::{LoginOptions, LoginOutcome, Profile, WebBridgeExt};
use ts_rs::TS;
use url::Url;

use crate::backend::{Backend, FeedBatch, WatchReport};
use crate::embed::EmbedServer;
use crate::error::{CommandError, CommandResult};

type BackendState<'a> = State<'a, Backend>;

// ---- App ---------------------------------------------------------------

/// Facts about the running app, for the about and diagnostics screens.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppInfo {
    pub version: String,
    /// `macos`, `windows`, `linux`, `android` or `ios`.
    pub platform: String,
    pub mobile: bool,
    /// Bytes in the media cache.
    #[ts(type = "number")]
    pub media_cache_bytes: u64,
    /// Whether this build updates itself; see `updates`.
    pub updates: bool,
}

#[tauri::command]
pub fn app_info<R: Runtime>(app: AppHandle<R>, backend: BackendState<'_>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.into(),
        mobile: cfg!(mobile),
        media_cache_bytes: backend.media().cache_size(),
        updates: crate::updates::supported(crate::updates::configured_pubkey(app.config())),
    }
}

/// Where the YouTube embed page is served; see [`crate::embed`]. It can
/// change while the app runs, if the system takes the port away.
#[tauri::command]
pub fn embed_page_url(server: State<'_, EmbedServer>) -> String {
    server.page_url().into()
}

#[tauri::command]
pub fn providers(backend: BackendState<'_>) -> Vec<ProviderDescriptor> {
    backend.providers()
}

/// Opens a page in the browser: a provider page (an item's permalink, a
/// creator) or one of the project's own (its website, its repository).
/// Only HTTPS links to those are opened, so a link that found its way into
/// the UI cannot send the user anywhere else.
#[tauri::command]
pub fn open_in_browser<R: Runtime>(
    app: AppHandle<R>,
    backend: BackendState<'_>,
    url: String,
) -> CommandResult<()> {
    let parsed = Url::parse(&url).map_err(|_| CommandError::invalid("not a valid link"))?;
    let providers = backend.providers();
    let origins: Vec<&str> = providers
        .iter()
        .map(|provider| provider.origin.as_str())
        .collect();
    if !is_openable(&parsed, &origins) {
        return Err(CommandError::invalid(
            "only links to supported providers and to Doomscroll can be opened",
        ));
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|error| CommandError::internal(error.to_string()))
}

/// The project's own pages, which the app links to (About, reporting a
/// broken provider, release notes). Keep in step with `src/lib/links.ts`.
const PROJECT_PAGES: [&str; 2] = [
    "https://github.com/DavidNiessen/doomscroll",
    "https://doomscroll.niessen.dev/",
];

/// Whether the app may open `url`: an HTTPS page of a provider at one of
/// `provider_origins`, or one of the project's own pages.
fn is_openable(url: &Url, provider_origins: &[&str]) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    provider_origins
        .iter()
        .any(|origin| is_provider_host(origin, host))
        || PROJECT_PAGES.iter().any(|page| is_within(url, page))
}

/// Whether `url` is the page `base` or below it: same host, and the path
/// starts with every segment of the base's path (GitHub's owner and
/// repository names are matched without regard to case).
fn is_within(url: &Url, base: &str) -> bool {
    let Ok(base) = Url::parse(base) else {
        return false;
    };
    if url.host_str() != base.host_str()
        || url.port_or_known_default() != base.port_or_known_default()
    {
        return false;
    }
    let segments = |url: &Url| -> Vec<String> {
        url.path_segments()
            .map(|segments| {
                segments
                    .filter(|segment| !segment.is_empty())
                    .map(str::to_ascii_lowercase)
                    .collect()
            })
            .unwrap_or_default()
    };
    segments(url).starts_with(&segments(&base))
}

/// Whether `host` belongs to the site at `origin` (`www.` stripped, any
/// subdomain allowed, e.g. `m.youtube.com` for `https://www.youtube.com`).
fn is_provider_host(origin: &str, host: &str) -> bool {
    let Some(site) = Url::parse(origin).ok().and_then(|url| {
        url.host_str()
            .map(|host| host.trim_start_matches("www.").to_owned())
    }) else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    host == site || host.ends_with(&format!(".{site}"))
}

// ---- Boards and feeds --------------------------------------------------

#[tauri::command]
pub async fn boards_list(backend: BackendState<'_>) -> CommandResult<Vec<Board>> {
    backend.boards().await
}

#[tauri::command]
pub async fn board_create(
    backend: BackendState<'_>,
    name: String,
    icon: Option<String>,
    feeds: Vec<NewFeed>,
) -> CommandResult<Board> {
    backend.create_board(name, icon, feeds).await
}

#[tauri::command]
pub async fn board_update(
    backend: BackendState<'_>,
    id: BoardId,
    name: String,
    icon: Option<String>,
) -> CommandResult<Board> {
    backend.update_board(id, name, icon).await
}

#[tauri::command]
pub async fn board_delete(backend: BackendState<'_>, id: BoardId) -> CommandResult<()> {
    backend.delete_board(id).await
}

#[tauri::command]
pub async fn boards_reorder(backend: BackendState<'_>, ids: Vec<BoardId>) -> CommandResult<()> {
    backend.reorder_boards(ids).await
}

#[tauri::command]
pub async fn feed_add(
    backend: BackendState<'_>,
    board_id: BoardId,
    feed: NewFeed,
) -> CommandResult<Feed> {
    backend.add_feed(board_id, feed).await
}

#[tauri::command]
pub async fn feed_update(
    backend: BackendState<'_>,
    id: FeedId,
    feed: NewFeed,
) -> CommandResult<Feed> {
    backend.update_feed(id, feed).await
}

#[tauri::command]
pub async fn feed_remove(backend: BackendState<'_>, id: FeedId) -> CommandResult<()> {
    backend.remove_feed(id).await
}

#[tauri::command]
pub async fn feeds_reorder(
    backend: BackendState<'_>,
    board_id: BoardId,
    ids: Vec<FeedId>,
) -> CommandResult<()> {
    backend.reorder_feeds(board_id, ids).await
}

#[tauri::command]
pub async fn feed_next(
    backend: BackendState<'_>,
    feed_id: FeedId,
    want: usize,
    refresh: bool,
) -> CommandResult<FeedBatch> {
    backend.next_batch(feed_id, want, refresh).await
}

#[tauri::command]
pub async fn feed_reset_session(backend: BackendState<'_>, feed_id: FeedId) -> CommandResult<()> {
    backend.reset_feed_session(feed_id).await
}

#[tauri::command]
pub async fn feed_show_check(
    backend: BackendState<'_>,
    feed_id: FeedId,
    title: String,
) -> CommandResult<bool> {
    backend.show_feed_check(feed_id, title).await
}

#[tauri::command]
pub fn media_prefetch(backend: BackendState<'_>, urls: Vec<String>) {
    backend.prefetch(&urls);
}

#[tauri::command]
pub async fn media_cache_clear(backend: BackendState<'_>) -> CommandResult<()> {
    backend
        .media()
        .clear_cache()
        .await
        .map_err(|error| CommandError::internal(error.to_string()))
}

// ---- Library and history -----------------------------------------------

#[tauri::command]
pub async fn watch_record(backend: BackendState<'_>, report: WatchReport) -> CommandResult<()> {
    backend.record_watch(report).await
}

#[tauri::command]
pub async fn library_save(
    backend: BackendState<'_>,
    item_key: ItemKey,
    collection_id: Option<CollectionId>,
) -> CommandResult<()> {
    backend.save_item(item_key, collection_id).await
}

#[tauri::command]
pub async fn library_unsave(
    backend: BackendState<'_>,
    item_key: ItemKey,
    collection_id: Option<CollectionId>,
) -> CommandResult<()> {
    backend.unsave_item(item_key, collection_id).await
}

#[tauri::command]
pub async fn library_list(
    backend: BackendState<'_>,
    query: LibraryQuery,
) -> CommandResult<Vec<LibraryEntry>> {
    backend.saved(query).await
}

#[tauri::command]
pub async fn history_list(
    backend: BackendState<'_>,
    query: LibraryQuery,
) -> CommandResult<Vec<HistoryEntry>> {
    backend.history(query).await
}

#[tauri::command]
pub async fn history_delete(backend: BackendState<'_>, id: i64) -> CommandResult<()> {
    backend.delete_history_entry(id).await
}

/// Deletes the views watched since `since_ms` (e.g. the last hour), or the
/// whole history if it is missing.
#[tauri::command]
pub async fn history_clear(backend: BackendState<'_>, since_ms: Option<i64>) -> CommandResult<()> {
    backend.clear_history(since_ms).await
}

#[tauri::command]
pub async fn collections_list(backend: BackendState<'_>) -> CommandResult<Vec<Collection>> {
    backend.collections().await
}

#[tauri::command]
pub async fn collection_create(
    backend: BackendState<'_>,
    name: String,
) -> CommandResult<Collection> {
    backend.create_collection(name).await
}

#[tauri::command]
pub async fn collection_rename(
    backend: BackendState<'_>,
    id: CollectionId,
    name: String,
) -> CommandResult<()> {
    backend.rename_collection(id, name).await
}

#[tauri::command]
pub async fn collection_delete(backend: BackendState<'_>, id: CollectionId) -> CommandResult<()> {
    backend.delete_collection(id).await
}

// ---- Accounts ----------------------------------------------------------

#[tauri::command]
pub async fn accounts_list(backend: BackendState<'_>) -> CommandResult<Vec<Account>> {
    backend.accounts().await
}

/// Shows the provider's sign-in page and stores the account once the user
/// signed in. `None` means the user closed the window.
#[tauri::command]
pub async fn account_sign_in<R: Runtime>(
    app: AppHandle<R>,
    backend: BackendState<'_>,
    provider: ProviderId,
) -> CommandResult<Option<Account>> {
    let descriptor = descriptor(&backend, provider)?;
    let id = AccountId::new();
    match app
        .webbridge()
        .login(login_options(&descriptor, id)?)
        .await?
    {
        LoginOutcome::SignedIn { .. } => backend.add_account(id, provider).await.map(Some),
        LoginOutcome::Cancelled => {
            // Drop whatever the abandoned sign-in stored.
            clear_profile(&app, id).await;
            Ok(None)
        }
    }
}

/// Signs an existing (usually expired) account in again.
#[tauri::command]
pub async fn account_reauthenticate<R: Runtime>(
    app: AppHandle<R>,
    backend: BackendState<'_>,
    id: AccountId,
) -> CommandResult<Option<Account>> {
    let account = backend.account(id).await?;
    let descriptor = descriptor(&backend, account.provider)?;
    match app
        .webbridge()
        .login(login_options(&descriptor, id)?)
        .await?
    {
        LoginOutcome::SignedIn { .. } => backend.account_renewed(&account).await.map(Some),
        LoginOutcome::Cancelled => Ok(None),
    }
}

#[tauri::command]
pub async fn account_rename(
    backend: BackendState<'_>,
    id: AccountId,
    label: String,
) -> CommandResult<Account> {
    backend.rename_account(id, label).await
}

/// Removes an account and deletes its sign-in data from this device.
#[tauri::command]
pub async fn account_remove<R: Runtime>(
    app: AppHandle<R>,
    backend: BackendState<'_>,
    id: AccountId,
) -> CommandResult<()> {
    let account = backend.account(id).await?;
    backend.remove_account(&account).await?;
    clear_profile(&app, id).await;
    Ok(())
}

fn descriptor(backend: &Backend, provider: ProviderId) -> CommandResult<ProviderDescriptor> {
    backend
        .providers()
        .into_iter()
        .find(|descriptor| descriptor.id == provider)
        .ok_or_else(|| CommandError::NotFound {
            what: format!("provider {provider}"),
        })
}

fn login_options(descriptor: &ProviderDescriptor, id: AccountId) -> CommandResult<LoginOptions> {
    let parse =
        |url: &str| Url::parse(url).map_err(|error| CommandError::internal(error.to_string()));
    Ok(LoginOptions {
        url: parse(&descriptor.login.url)?,
        profile: Profile::Persistent { id: *id.as_uuid() },
        title: format!("Sign in to {}", descriptor.name),
        user_agent: None,
        cookie_url: parse(&descriptor.login.cookie_url)?,
        session_cookies: descriptor.login.session_cookies.clone(),
    })
}

async fn clear_profile<R: Runtime>(app: &AppHandle<R>, id: AccountId) {
    if let Err(error) = app.webbridge().clear_profile(*id.as_uuid()).await {
        tracing::warn!(%error, "could not delete an account's sign-in data");
    }
}

// ---- Settings, filters, statistics, data -------------------------------

#[tauri::command]
pub async fn settings_get(backend: BackendState<'_>) -> CommandResult<AppSettings> {
    backend.settings().await
}

#[tauri::command]
pub async fn settings_save<R: Runtime>(
    app: AppHandle<R>,
    backend: BackendState<'_>,
    settings: AppSettings,
) -> CommandResult<AppSettings> {
    let saved = backend.save_settings(settings).await?;
    crate::window::set_title_bar(&app, saved.title_bar);
    Ok(saved)
}

#[tauri::command]
pub async fn filters_list(backend: BackendState<'_>) -> CommandResult<Vec<FilterRule>> {
    backend.filter_rules().await
}

#[tauri::command]
pub async fn filter_add(
    backend: BackendState<'_>,
    kind: FilterRuleKind,
    value: String,
    provider: Option<ProviderId>,
) -> CommandResult<FilterRule> {
    backend.add_filter_rule(kind, value, provider).await
}

#[tauri::command]
pub async fn filter_remove(backend: BackendState<'_>, id: String) -> CommandResult<()> {
    backend.remove_filter_rule(id).await
}

#[tauri::command]
pub async fn usage_record(
    backend: BackendState<'_>,
    started_at: i64,
    ended_at: i64,
    board_id: Option<BoardId>,
) -> CommandResult<()> {
    backend.record_usage(started_at, ended_at, board_id).await
}

#[tauri::command]
pub async fn usage_stats(
    backend: BackendState<'_>,
    days: u32,
    utc_offset_minutes: i32,
) -> CommandResult<UsageStats> {
    backend.usage_stats(days, utc_offset_minutes).await
}

#[tauri::command]
pub async fn usage_today(backend: BackendState<'_>, utc_offset_minutes: i32) -> CommandResult<u64> {
    backend.screen_time_today(utc_offset_minutes).await
}

/// Deletes all user data on this device, including sign-ins.
#[tauri::command]
pub async fn data_wipe<R: Runtime>(
    app: AppHandle<R>,
    backend: BackendState<'_>,
) -> CommandResult<()> {
    for account in backend.wipe().await? {
        clear_profile(&app, account.id).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_provider_hosts() {
        assert!(is_provider_host("https://www.tiktok.com", "www.tiktok.com"));
        assert!(is_provider_host("https://www.tiktok.com", "tiktok.com"));
        assert!(is_provider_host(
            "https://www.youtube.com/",
            "m.youtube.com"
        ));
        assert!(!is_provider_host("https://www.tiktok.com", "nottiktok.com"));
        assert!(!is_provider_host(
            "https://www.tiktok.com",
            "tiktok.com.evil.example"
        ));
    }

    fn openable(url: &str) -> bool {
        is_openable(&Url::parse(url).unwrap(), &["https://www.tiktok.com"])
    }

    #[test]
    fn opens_provider_pages_over_https_only() {
        assert!(openable("https://www.tiktok.com/@someone/video/1"));
        assert!(!openable("http://www.tiktok.com/@someone"));
        assert!(!openable("https://example.com/"));
        assert!(!openable("file:///etc/passwd"));
    }

    #[test]
    fn opens_the_projects_own_pages() {
        assert!(openable("https://github.com/DavidNiessen/doomscroll"));
        assert!(openable(
            "https://github.com/davidniessen/doomscroll/issues/new?template=provider-broken.yml"
        ));
        assert!(openable(
            "https://github.com/DavidNiessen/doomscroll/compare/v0.1.0...v0.2.0"
        ));
        assert!(openable("https://doomscroll.niessen.dev/"));
        assert!(openable("https://doomscroll.niessen.dev/docs/privacy/"));
    }

    #[test]
    fn opens_nothing_else_on_the_projects_hosts() {
        assert!(!openable("https://github.com/DavidNiessen"));
        assert!(!openable("https://github.com/DavidNiessen/doomscroll-evil"));
        assert!(!openable("https://github.com/someone/doomscroll"));
        assert!(!openable(
            "https://github.com/DavidNiessen/doomscroll/../other"
        ));
        assert!(!openable("https://niessen.dev/"));
        assert!(!openable("https://evil.doomscroll.niessen.dev/"));
        assert!(!openable("https://doomscroll.niessen.dev.evil.example/"));
        assert!(!openable(
            "https://github.com.evil.example/DavidNiessen/doomscroll"
        ));
        assert!(!openable("http://github.com/DavidNiessen/doomscroll"));
        assert!(!openable("https://github.com:8443/DavidNiessen/doomscroll"));
    }
}
