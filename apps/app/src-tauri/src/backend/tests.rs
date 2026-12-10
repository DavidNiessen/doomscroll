use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};

use async_trait::async_trait;
use doomscroll_core::model::Media;
use doomscroll_core::provider::{Cursor, LoginSpec, MediaPolicy, Page, SourceSupport};
use doomscroll_core::source::{FeedSource, SourceKind};
use doomscroll_core::storage::{FeedOptions, NewAccount};
use doomscroll_core::testing::{StaticHttp, guest_session, video_item};
use doomscroll_core::transport::{Locale, Session};
use doomscroll_media::ProxyConfig;

use super::*;
use crate::sessions::LiveSession;

/// Serves pages of three items: page `n` holds items `3n..3n+3`. Errors
/// queued with `fail_next` are returned first.
#[derive(Debug)]
struct FakeProvider {
    descriptor: ProviderDescriptor,
    failures: Mutex<VecDeque<ProviderError>>,
    calls: AtomicUsize,
}

impl FakeProvider {
    fn new() -> Self {
        Self {
            descriptor: ProviderDescriptor {
                id: ProviderId::TikTok,
                name: "Fake".into(),
                origin: "https://fake.example/".into(),
                sources: vec![
                    SourceSupport::new(SourceKind::ForYou, AuthRequirement::Optional),
                    SourceSupport::new(SourceKind::Following, AuthRequirement::Required),
                    SourceSupport::new(SourceKind::Hashtag, AuthRequirement::None),
                ],
                login: LoginSpec {
                    url: "https://fake.example/login".into(),
                    cookie_url: "https://fake.example/".into(),
                    session_cookies: vec!["sessionid".into()],
                },
                requires_bridge: false,
                media: MediaPolicy {
                    allowed_hosts: vec!["cdn.example.com".into()],
                    referer: None,
                    send_cookies: false,
                },
            },
            failures: Mutex::new(VecDeque::new()),
            calls: AtomicUsize::new(0),
        }
    }

    fn fail_next(&self, error: ProviderError) {
        self.failures.lock().unwrap().push_back(error);
    }
}

#[async_trait]
impl Provider for FakeProvider {
    fn descriptor(&self) -> &ProviderDescriptor {
        &self.descriptor
    }

    async fn fetch_page(
        &self,
        _session: &Session,
        _source: &FeedSource,
        cursor: Option<&Cursor>,
    ) -> Result<Page, ProviderError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if let Some(error) = self.failures.lock().unwrap().pop_front() {
            return Err(error);
        }
        let page: usize = cursor.map_or(0, |cursor| cursor.0.parse().unwrap());
        Ok(Page {
            items: (page * 3..page * 3 + 3)
                .map(|n| video_item(ProviderId::TikTok, &n.to_string()))
                .collect(),
            next: Some(Cursor((page + 1).to_string())),
        })
    }
}

#[derive(Default)]
struct FakeSessions {
    created: AtomicUsize,
    invalidated: Mutex<Vec<(ProviderId, Option<AccountId>)>>,
    invalidated_all: AtomicUsize,
    locale: Mutex<Option<Locale>>,
    shown: Mutex<Vec<(ProviderId, Option<AccountId>, String)>>,
}

#[async_trait]
impl SessionSource for FakeSessions {
    async fn session(
        &self,
        provider: &Arc<dyn Provider>,
        _account: Option<&Account>,
    ) -> Result<Arc<LiveSession>, ProviderError> {
        self.created.fetch_add(1, Ordering::SeqCst);
        let media = MediaContext::new(provider.descriptor().media.clone(), None, None).unwrap();
        Ok(Arc::new(LiveSession::new(
            guest_session(Arc::new(StaticHttp::default())),
            Arc::new(media),
        )))
    }

    fn invalidate(&self, provider: ProviderId, account: Option<AccountId>) {
        self.invalidated.lock().unwrap().push((provider, account));
    }

    async fn show_page(
        &self,
        provider: ProviderId,
        account: Option<AccountId>,
        title: &str,
    ) -> Result<bool, ProviderError> {
        self.shown
            .lock()
            .unwrap()
            .push((provider, account, title.to_owned()));
        Ok(true)
    }

    fn invalidate_all(&self) {
        self.invalidated_all.fetch_add(1, Ordering::SeqCst);
    }

    fn set_locale(&self, locale: Locale) {
        *self.locale.lock().unwrap() = Some(locale);
    }
}

#[derive(Default)]
struct CountingEvents(AtomicUsize);

impl Events for CountingEvents {
    fn accounts_changed(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

struct Harness {
    backend: Backend,
    provider: Arc<FakeProvider>,
    sessions: Arc<FakeSessions>,
    events: Arc<CountingEvents>,
    _dir: tempfile::TempDir,
}

impl Harness {
    async fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let media = MediaProxy::open(ProxyConfig::new(dir.path().join("media")))
            .await
            .unwrap();
        let provider = Arc::new(FakeProvider::new());
        let sessions = Arc::new(FakeSessions::default());
        let events = Arc::new(CountingEvents::default());
        let backend = Backend::new(
            Arc::new(Database::open_in_memory().unwrap()),
            vec![Arc::clone(&provider) as Arc<dyn Provider>],
            Arc::clone(&sessions) as Arc<dyn SessionSource>,
            Arc::new(media),
            Arc::clone(&events) as Arc<dyn Events>,
        )
        .unwrap();
        Self {
            backend,
            provider,
            sessions,
            events,
            _dir: dir,
        }
    }

    async fn board_with(&self, feeds: Vec<NewFeed>) -> Board {
        self.backend
            .create_board("Mix".into(), None, feeds)
            .await
            .unwrap()
    }

    async fn account(&self) -> Account {
        let id = AccountId::new();
        self.backend
            .db(move |db| {
                db.create_account(NewAccount {
                    id,
                    provider: ProviderId::TikTok,
                    label: "Me".into(),
                    handle: None,
                    avatar_url: None,
                })
            })
            .await
            .unwrap()
    }
}

fn feed(source: FeedSource) -> NewFeed {
    NewFeed {
        provider: ProviderId::TikTok,
        source,
        account_id: None,
        title: None,
        options: FeedOptions::default(),
    }
}

fn ids(batch: &FeedBatch) -> Vec<&str> {
    batch.items.iter().map(|item| item.id.as_str()).collect()
}

#[tokio::test]
async fn loads_batches_with_proxied_media() {
    let harness = Harness::new().await;
    let board = harness.board_with(vec![feed(FeedSource::ForYou)]).await;
    let feed_id = board.feeds[0].id;

    // Whole provider pages come back, so a batch may exceed `want`.
    let first = harness.backend.next_batch(feed_id, 4, false).await.unwrap();
    assert_eq!(ids(&first), ["0", "1", "2", "3", "4", "5"]);
    assert!(!first.exhausted);
    let Media::Video { variants } = &first.items[0].media else {
        panic!("expected a video");
    };
    assert!(
        variants[0]
            .url
            .as_str()
            .starts_with(&doomscroll_media::media_url(""))
    );

    let second = harness.backend.next_batch(feed_id, 2, false).await.unwrap();
    assert_eq!(ids(&second), ["6", "7", "8"]);

    // A refresh starts over and may show the feed's own items again.
    let refreshed = harness.backend.next_batch(feed_id, 2, true).await.unwrap();
    assert_eq!(ids(&refreshed), ["0", "1", "2"]);
}

#[tokio::test]
async fn prefetches_from_threads_without_a_runtime() {
    let harness = Harness::new().await;
    let backend = Arc::new(harness.backend);
    let urls = vec![
        doomscroll_media::media_url("unknown-token"),
        "not-a-media-url/".to_owned(),
    ];
    // Synchronous commands run on the main thread, outside any runtime.
    let caller = {
        let backend = Arc::clone(&backend);
        std::thread::spawn(move || backend.prefetch(&urls))
    };
    caller.join().expect("prefetching must not panic");
}

#[tokio::test]
async fn never_shows_an_item_in_two_columns() {
    let harness = Harness::new().await;
    let board = harness
        .board_with(vec![feed(FeedSource::ForYou), feed(FeedSource::ForYou)])
        .await;
    let left = harness
        .backend
        .next_batch(board.feeds[0].id, 3, false)
        .await
        .unwrap();
    let right = harness
        .backend
        .next_batch(board.feeds[1].id, 3, false)
        .await
        .unwrap();
    assert_eq!(ids(&left), ["0", "1", "2"]);
    assert_eq!(ids(&right), ["3", "4", "5"]);
    assert_eq!(right.hidden, 3);
}

#[tokio::test]
async fn validates_feeds() {
    let harness = Harness::new().await;
    let board = harness.board_with(Vec::new()).await;

    let following = harness
        .backend
        .add_feed(board.id, feed(FeedSource::Following))
        .await;
    assert_eq!(
        following.unwrap_err(),
        CommandError::Provider {
            error: ProviderError::AuthRequired
        }
    );

    let empty = harness
        .backend
        .add_feed(board.id, feed(FeedSource::Hashtag { tag: " # ".into() }))
        .await;
    assert!(matches!(empty, Err(CommandError::Invalid { .. })));

    let search = harness
        .backend
        .add_feed(
            board.id,
            feed(FeedSource::Search {
                query: "cats".into(),
            }),
        )
        .await;
    assert!(matches!(
        search,
        Err(CommandError::Provider {
            error: ProviderError::Unsupported { .. }
        })
    ));

    let tag = harness
        .backend
        .add_feed(
            board.id,
            feed(FeedSource::Hashtag {
                tag: "#Cats".into(),
            }),
        )
        .await
        .unwrap();
    assert_eq!(tag.source, FeedSource::Hashtag { tag: "cats".into() });

    let account = harness.account().await;
    let signed_in = harness
        .backend
        .add_feed(
            board.id,
            NewFeed {
                account_id: Some(account.id),
                ..feed(FeedSource::Following)
            },
        )
        .await;
    assert!(signed_in.is_ok());

    assert!(matches!(
        harness
            .backend
            .create_board("  ".into(), None, Vec::new())
            .await,
        Err(CommandError::Invalid { .. })
    ));
}

#[tokio::test]
async fn marks_accounts_expired_when_the_provider_rejects_the_session() {
    let harness = Harness::new().await;
    let account = harness.account().await;
    let board = harness
        .board_with(vec![NewFeed {
            account_id: Some(account.id),
            ..feed(FeedSource::ForYou)
        }])
        .await;
    let feed_id = board.feeds[0].id;

    harness.provider.fail_next(ProviderError::SessionExpired);
    let error = harness.backend.next_batch(feed_id, 3, false).await;
    assert_eq!(
        error.unwrap_err(),
        CommandError::Provider {
            error: ProviderError::SessionExpired
        }
    );
    let stored = harness.backend.account(account.id).await.unwrap();
    assert_eq!(stored.status, AccountStatus::Expired);
    assert_eq!(harness.events.0.load(Ordering::SeqCst), 1);
    assert_eq!(
        harness.sessions.invalidated.lock().unwrap().as_slice(),
        [(ProviderId::TikTok, Some(account.id))]
    );

    // A later success revives the account.
    harness.backend.next_batch(feed_id, 3, false).await.unwrap();
    let stored = harness.backend.account(account.id).await.unwrap();
    assert_eq!(stored.status, AccountStatus::Active);
    assert_eq!(harness.events.0.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn reopens_crashed_provider_pages() {
    let harness = Harness::new().await;
    let board = harness.board_with(vec![feed(FeedSource::ForYou)]).await;
    harness
        .provider
        .fail_next(ProviderError::bridge("the page closed"));
    assert!(
        harness
            .backend
            .next_batch(board.feeds[0].id, 3, false)
            .await
            .is_err()
    );
    assert_eq!(
        harness.sessions.invalidated.lock().unwrap().as_slice(),
        [(ProviderId::TikTok, None)]
    );
    assert_eq!(harness.events.0.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn opens_a_fresh_page_after_a_refusal_but_keeps_one_showing_a_check() {
    let harness = Harness::new().await;
    let board = harness.board_with(vec![feed(FeedSource::ForYou)]).await;
    let feed_id = board.feeds[0].id;

    harness
        .provider
        .fail_next(ProviderError::refused("TikTok returned an empty response"));
    harness
        .backend
        .next_batch(feed_id, 3, false)
        .await
        .unwrap_err();
    assert_eq!(
        harness.sessions.invalidated.lock().unwrap().as_slice(),
        [(ProviderId::TikTok, None)]
    );

    // The page showing the check stays, so the user can solve it there.
    harness.provider.fail_next(ProviderError::Challenge {
        message: "the page shows a verification check".into(),
    });
    harness
        .backend
        .next_batch(feed_id, 3, false)
        .await
        .unwrap_err();
    assert_eq!(harness.sessions.invalidated.lock().unwrap().len(), 1);

    assert!(
        harness
            .backend
            .show_feed_check(feed_id, "Check on TikTok".into())
            .await
            .unwrap()
    );
    assert_eq!(
        harness.sessions.shown.lock().unwrap().as_slice(),
        [(ProviderId::TikTok, None, "Check on TikTok".to_owned())]
    );

    // Trying again instead opens a fresh page.
    harness.backend.reset_feed_session(feed_id).await.unwrap();
    assert_eq!(harness.sessions.invalidated.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn saves_items_by_key_and_reports_saved_state() {
    let harness = Harness::new().await;
    let board = harness.board_with(vec![feed(FeedSource::ForYou)]).await;
    let feed_id = board.feeds[0].id;
    let batch = harness.backend.next_batch(feed_id, 3, false).await.unwrap();
    let key = batch.items[1].key.clone();

    harness.backend.save_item(key.clone(), None).await.unwrap();
    let saved = harness
        .backend
        .saved(LibraryQuery::default())
        .await
        .unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].item.key, key);
    let Media::Video { variants } = &saved[0].item.media else {
        panic!("expected a video");
    };
    assert!(
        variants[0]
            .url
            .as_str()
            .starts_with(&doomscroll_media::media_url("")),
        "stored items are proxied too"
    );

    let refreshed = harness.backend.next_batch(feed_id, 3, true).await.unwrap();
    assert_eq!(refreshed.saved, std::slice::from_ref(&key));

    let unknown = harness
        .backend
        .save_item(ItemKey::from("tiktok:nope".to_owned()), None)
        .await;
    assert!(matches!(unknown, Err(CommandError::NotFound { .. })));

    harness.backend.unsave_item(key, None).await.unwrap();
    assert!(
        harness
            .backend
            .saved(LibraryQuery::default())
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn records_history_unless_disabled_or_incognito() {
    let harness = Harness::new().await;
    let board = harness
        .board_with(vec![
            feed(FeedSource::ForYou),
            NewFeed {
                options: FeedOptions {
                    incognito: true,
                    ..FeedOptions::default()
                },
                ..feed(FeedSource::Hashtag { tag: "cats".into() })
            },
        ])
        .await;
    let (normal, incognito) = (board.feeds[0].id, board.feeds[1].id);
    let items = harness.backend.next_batch(normal, 3, false).await.unwrap();
    let hidden = harness
        .backend
        .next_batch(incognito, 3, false)
        .await
        .unwrap();
    let report = |key: &ItemKey, feed_id| WatchReport {
        item_key: key.clone(),
        feed_id: Some(feed_id),
        board_id: Some(board.id),
        watch_ms: 4000,
        completed: true,
    };

    harness
        .backend
        .record_watch(report(&items.items[0].key, normal))
        .await
        .unwrap();
    harness
        .backend
        .record_watch(report(&hidden.items[0].key, incognito))
        .await
        .unwrap();
    let history = harness
        .backend
        .history(LibraryQuery::default())
        .await
        .unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].item.key, items.items[0].key);

    let mut settings = harness.backend.settings().await.unwrap();
    settings.privacy.record_history = false;
    harness.backend.save_settings(settings).await.unwrap();
    harness
        .backend
        .record_watch(report(&items.items[1].key, normal))
        .await
        .unwrap();
    assert_eq!(
        harness
            .backend
            .history(LibraryQuery::default())
            .await
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn hides_watched_items_in_the_feeds_that_ask() {
    let harness = Harness::new().await;
    let mut settings = harness.backend.settings().await.unwrap();
    settings.feed.dedupe_across_feeds = false;
    harness.backend.save_settings(settings).await.unwrap();
    let board = harness
        .board_with(vec![feed(FeedSource::ForYou), feed(FeedSource::ForYou)])
        .await;
    let (hiding, showing) = (board.feeds[0].id, board.feeds[1].id);
    let first = harness.backend.next_batch(hiding, 3, false).await.unwrap();
    harness
        .backend
        .record_watch(WatchReport {
            item_key: first.items[0].key.clone(),
            feed_id: Some(hiding),
            board_id: None,
            watch_ms: 1000,
            completed: false,
        })
        .await
        .unwrap();

    let mut change = feed(FeedSource::ForYou);
    change.options.hide_watched = true;
    harness.backend.update_feed(hiding, change).await.unwrap();
    let again = harness.backend.next_batch(hiding, 3, true).await.unwrap();
    assert_eq!(ids(&again), ["1", "2", "3", "4", "5"]);
    assert_eq!(again.hidden, 1);

    let other = harness.backend.next_batch(showing, 3, false).await.unwrap();
    assert_eq!(ids(&other), ["0", "1", "2"]);
    assert_eq!(other.hidden, 0);
}

#[tokio::test]
async fn applies_each_feeds_own_video_length() {
    let harness = Harness::new().await;
    let mut settings = harness.backend.settings().await.unwrap();
    settings.feed.dedupe_across_feeds = false;
    harness.backend.save_settings(settings).await.unwrap();
    // Every fake video is 15 seconds long.
    let mut long_only = feed(FeedSource::ForYou);
    long_only.options.min_duration_secs = Some(20);
    let mut short_only = feed(FeedSource::ForYou);
    short_only.options.max_duration_secs = Some(15);
    let board = harness.board_with(vec![long_only, short_only]).await;

    let long = harness
        .backend
        .next_batch(board.feeds[0].id, 3, false)
        .await
        .unwrap();
    assert!(long.items.is_empty());
    assert!(long.hidden > 0);
    let short = harness
        .backend
        .next_batch(board.feeds[1].id, 3, false)
        .await
        .unwrap();
    assert_eq!(ids(&short), ["0", "1", "2"]);
    assert_eq!(short.hidden, 0);
}

#[tokio::test]
async fn rejects_video_lengths_that_hide_everything() {
    let harness = Harness::new().await;
    let mut impossible = feed(FeedSource::ForYou);
    impossible.options.min_duration_secs = Some(60);
    impossible.options.max_duration_secs = Some(30);
    assert!(
        harness
            .backend
            .create_board("Mix".into(), None, vec![impossible.clone()])
            .await
            .is_err()
    );
    let board = harness.board_with(vec![feed(FeedSource::ForYou)]).await;
    assert!(
        harness
            .backend
            .update_feed(board.feeds[0].id, impossible)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn editing_a_feed_restarts_it() {
    let harness = Harness::new().await;
    let board = harness.board_with(vec![feed(FeedSource::ForYou)]).await;
    let feed_id = board.feeds[0].id;
    harness.backend.next_batch(feed_id, 3, false).await.unwrap();

    let mut settings = harness.backend.settings().await.unwrap();
    settings.feed.dedupe_across_feeds = false;
    harness.backend.save_settings(settings).await.unwrap();
    harness
        .backend
        .update_feed(feed_id, feed(FeedSource::Hashtag { tag: "dogs".into() }))
        .await
        .unwrap();
    let batch = harness.backend.next_batch(feed_id, 3, false).await.unwrap();
    assert_eq!(ids(&batch), ["0", "1", "2"]);
}

#[tokio::test]
async fn applies_language_changes_to_new_sessions() {
    let harness = Harness::new().await;
    let mut settings = harness.backend.settings().await.unwrap();
    settings.language = Some("de".into());
    harness.backend.save_settings(settings).await.unwrap();
    assert_eq!(harness.sessions.invalidated_all.load(Ordering::SeqCst), 1);
    assert_eq!(
        harness
            .sessions
            .locale
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .language,
        "de"
    );
}

#[tokio::test]
async fn wipes_everything() {
    let harness = Harness::new().await;
    let account = harness.account().await;
    let board = harness.board_with(vec![feed(FeedSource::ForYou)]).await;
    let batch = harness
        .backend
        .next_batch(board.feeds[0].id, 3, false)
        .await
        .unwrap();
    harness
        .backend
        .save_item(batch.items[0].key.clone(), None)
        .await
        .unwrap();

    let removed = harness.backend.wipe().await.unwrap();
    assert_eq!(removed, [account]);
    assert!(harness.backend.boards().await.unwrap().is_empty());
    assert!(harness.backend.accounts().await.unwrap().is_empty());
    assert!(
        harness
            .backend
            .saved(LibraryQuery::default())
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(harness.sessions.invalidated_all.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn names_new_accounts_after_their_provider() {
    let harness = Harness::new().await;
    let first = harness
        .backend
        .add_account(AccountId::new(), ProviderId::TikTok)
        .await
        .unwrap();
    let second = harness
        .backend
        .add_account(AccountId::new(), ProviderId::TikTok)
        .await
        .unwrap();
    assert_eq!(first.label, "TikTok");
    assert_eq!(second.label, "TikTok 2");
    assert_eq!(harness.events.0.load(Ordering::SeqCst), 2);
    assert!(
        harness
            .backend
            .rename_account(first.id, " ".into())
            .await
            .is_err()
    );
}

#[test]
fn builds_filters_from_the_settings_and_the_feed() {
    let mut settings = AppSettings::default();
    settings.feed.hide_sponsored = true;
    let options = FeedOptions {
        min_duration_secs: Some(5),
        ..FeedOptions::default()
    };
    let filters = filter_set(&settings, &options, &[]);
    assert_eq!(filters.min_duration_ms, Some(5000));
    assert!(filters.hide_sponsored);
    assert_eq!(filters.max_duration_ms, None);
}

#[test]
fn caps_names() {
    assert_eq!(board_name("  Morning  ").unwrap(), "Morning");
    assert_eq!(board_name(&"x".repeat(100)).unwrap().len(), 60);
    assert!(collection_name("").is_err());
}

#[test]
fn keeps_a_minimum_cache_size() {
    let mut settings = AppSettings::default();
    settings.media.cache_size_mb = 1;
    assert_eq!(cache_capacity(&settings), 64 * 1024 * 1024);
}
