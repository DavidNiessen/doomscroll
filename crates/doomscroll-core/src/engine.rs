//! The feed engine: turns raw provider pages into clean batches for the UI.
//!
//! Each feed (column) owns a [`FeedStream`] that tracks its pagination cursor.
//! Calling [`FeedStream::next_batch`] keeps fetching pages until enough items
//! survive filtering and de-duplication, so the UI always receives a full
//! batch even when a provider returns many repeats or filtered items.

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};

use parking_lot::Mutex;

use crate::error::ProviderError;
use crate::filter::{FilterReason, FilterSet};
use crate::ids::{FeedId, ItemKey, ProviderId};
use crate::model::FeedItem;
use crate::provider::{Cursor, Provider};
use crate::source::FeedSource;
use crate::transport::Session;

/// Consecutive pages without a single new item after which a feed is
/// considered exhausted. Protects against providers that keep returning
/// the same items forever.
const MAX_STALE_PAGES: u32 = 3;

/// Knows which items the user watched before (backed by watch history).
pub trait SeenIndex: Send + Sync {
    fn has_seen(&self, key: &ItemKey) -> bool;
}

/// Which feed each item was handed to during this app session.
///
/// Used to avoid showing the same video in two columns at once, which
/// happens easily when two columns show the same recommendation feed. An
/// item stays with the feed that got it first, so that feed may show it
/// again (after a refresh) while every other feed skips it.
#[derive(Debug, Default)]
pub struct SharedSeen(Mutex<HashMap<ItemKey, FeedId>>);

impl SharedSeen {
    /// Hands `key` to `feed`. Returns `false` if another feed has it.
    pub fn claim(&self, key: &ItemKey, feed: FeedId) -> bool {
        match self.0.lock().entry(key.clone()) {
            Entry::Occupied(owner) => *owner.get() == feed,
            Entry::Vacant(slot) => {
                slot.insert(feed);
                true
            }
        }
    }

    /// Returns the items of a feed that was removed to the pool.
    pub fn release(&self, feed: FeedId) {
        self.0.lock().retain(|_, owner| *owner != feed);
    }

    pub fn clear(&self) {
        self.0.lock().clear();
    }
}

/// Static configuration of a feed stream.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FeedConfig {
    pub id: FeedId,
    pub provider: ProviderId,
    pub source: FeedSource,
    pub signed_in: bool,
}

/// Per-request knobs for [`FeedStream::next_batch`].
#[derive(Clone, Copy)]
pub struct BatchContext<'a> {
    pub filters: &'a FilterSet,
    /// Skip items from watch history ("hide already watched").
    pub seen: Option<&'a dyn SeenIndex>,
    /// Skip items already shown in another column.
    pub shared: Option<&'a SharedSeen>,
    /// Desired number of items.
    pub want: usize,
    /// Upper bound of provider pages fetched for one batch.
    pub max_pages: usize,
}

impl std::fmt::Debug for BatchContext<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BatchContext")
            .field("filters", self.filters)
            .field("seen", &self.seen.is_some())
            .field("shared", &self.shared.is_some())
            .field("want", &self.want)
            .field("max_pages", &self.max_pages)
            .finish()
    }
}

/// The result of one [`FeedStream::next_batch`] call.
#[derive(Debug, Clone, PartialEq)]
pub struct Batch {
    pub items: Vec<FeedItem>,
    /// How many items were hidden, by reason, for diagnostics.
    pub filtered: Vec<FilterReason>,
    /// No more items will follow.
    pub exhausted: bool,
}

/// Pagination state of one feed.
#[derive(Debug)]
pub struct FeedStream {
    config: FeedConfig,
    cursor: Option<Cursor>,
    started: bool,
    exhausted: bool,
    delivered: HashSet<ItemKey>,
    stale_pages: u32,
}

impl FeedStream {
    pub fn new(config: FeedConfig) -> Self {
        Self {
            config,
            cursor: None,
            started: false,
            exhausted: false,
            delivered: HashSet::new(),
            stale_pages: 0,
        }
    }

    pub const fn config(&self) -> &FeedConfig {
        &self.config
    }

    pub const fn is_exhausted(&self) -> bool {
        self.exhausted
    }

    /// Starts over from the first page (pull-to-refresh).
    pub fn reset(&mut self) {
        self.cursor = None;
        self.started = false;
        self.exhausted = false;
        self.delivered.clear();
        self.stale_pages = 0;
    }

    /// Fetches the next batch of items.
    ///
    /// On error, the cursor is left untouched so the call can be retried. If
    /// some items were already collected before the error they are returned
    /// and the error is swallowed; the next call will surface it again.
    pub async fn next_batch(
        &mut self,
        provider: &dyn Provider,
        session: &Session,
        ctx: BatchContext<'_>,
    ) -> Result<Batch, ProviderError> {
        provider.check_source(&self.config.source, self.config.signed_in)?;

        let mut items = Vec::with_capacity(ctx.want);
        let mut filtered = Vec::new();
        let mut pages = 0;

        while items.len() < ctx.want && !self.exhausted && pages < ctx.max_pages.max(1) {
            let cursor = if self.started {
                self.cursor.as_ref()
            } else {
                None
            };
            let page = match provider
                .fetch_page(session, &self.config.source, cursor)
                .await
            {
                Ok(page) => page,
                Err(error) if items.is_empty() => return Err(error),
                Err(error) => {
                    tracing::warn!(feed = %self.config.id, %error, "returning partial batch");
                    break;
                }
            };
            pages += 1;
            self.started = true;

            let mut fresh = 0;
            for item in page.items {
                if !self.delivered.insert(item.key.clone()) {
                    continue;
                }
                fresh += 1;
                if let Some(reason) = ctx.filters.evaluate(&item) {
                    filtered.push(reason);
                } else if ctx.seen.is_some_and(|seen| seen.has_seen(&item.key)) {
                    filtered.push(FilterReason::AlreadySeen);
                } else if ctx
                    .shared
                    .is_some_and(|shared| !shared.claim(&item.key, self.config.id))
                {
                    filtered.push(FilterReason::Duplicate);
                } else {
                    items.push(item);
                }
            }

            self.stale_pages = if fresh == 0 { self.stale_pages + 1 } else { 0 };
            match page.next {
                Some(next) if self.stale_pages < MAX_STALE_PAGES => self.cursor = Some(next),
                _ => self.exhausted = true,
            }
        }

        Ok(Batch {
            items,
            filtered,
            exhausted: self.exhausted,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::Arc;

    use async_trait::async_trait;

    use super::*;
    use crate::filter::{FilterRule, FilterRuleKind};
    use crate::model::fixtures::video_item;
    use crate::provider::{
        AuthRequirement, LoginSpec, MediaPolicy, Page, ProviderDescriptor, SourceSupport,
    };
    use crate::source::SourceKind;
    use crate::testing::{StaticHttp, guest_session};

    #[derive(Debug)]
    struct ScriptedProvider {
        descriptor: ProviderDescriptor,
        pages: Mutex<VecDeque<Result<Page, ProviderError>>>,
        calls: Mutex<Vec<Option<Cursor>>>,
    }

    impl ScriptedProvider {
        fn new(pages: Vec<Result<Page, ProviderError>>) -> Self {
            Self {
                descriptor: ProviderDescriptor {
                    id: ProviderId::TikTok,
                    name: "Test".into(),
                    origin: "https://example.com".into(),
                    sources: vec![
                        SourceSupport::new(SourceKind::ForYou, AuthRequirement::Optional),
                        SourceSupport::new(SourceKind::Following, AuthRequirement::Required),
                    ],
                    login: LoginSpec {
                        url: "https://example.com/login".into(),
                        cookie_url: "https://example.com".into(),
                        session_cookies: vec!["sid".into()],
                    },
                    requires_bridge: false,
                    media: MediaPolicy {
                        allowed_hosts: vec![],
                        referer: None,
                        send_cookies: false,
                    },
                },
                pages: Mutex::new(pages.into()),
                calls: Mutex::new(Vec::new()),
            }
        }
    }

    #[async_trait]
    impl Provider for ScriptedProvider {
        fn descriptor(&self) -> &ProviderDescriptor {
            &self.descriptor
        }

        async fn fetch_page(
            &self,
            _session: &Session,
            _source: &FeedSource,
            cursor: Option<&Cursor>,
        ) -> Result<Page, ProviderError> {
            self.calls.lock().push(cursor.cloned());
            self.pages.lock().pop_front().unwrap_or(Ok(Page::end()))
        }
    }

    #[allow(clippy::unnecessary_wraps, reason = "scripted pages are results")]
    fn page(ids: &[&str], next: Option<&str>) -> Result<Page, ProviderError> {
        Ok(Page {
            items: ids
                .iter()
                .map(|id| video_item(ProviderId::TikTok, id))
                .collect(),
            next: next.map(|n| Cursor(n.into())),
        })
    }

    fn stream(source: FeedSource) -> FeedStream {
        FeedStream::new(FeedConfig {
            id: FeedId::new(),
            provider: ProviderId::TikTok,
            source,
            signed_in: false,
        })
    }

    fn ctx(filters: &FilterSet, want: usize) -> BatchContext<'_> {
        BatchContext {
            filters,
            seen: None,
            shared: None,
            want,
            max_pages: 5,
        }
    }

    fn keys(batch: &Batch) -> Vec<&str> {
        batch.items.iter().map(|i| i.id.as_str()).collect()
    }

    #[tokio::test]
    async fn fills_batch_across_pages_and_passes_cursors() {
        let provider = ScriptedProvider::new(vec![
            page(&["1", "2"], Some("a")),
            page(&["3", "4"], Some("b")),
        ]);
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::default();
        let mut s = stream(FeedSource::ForYou);

        let batch = s
            .next_batch(&provider, &session, ctx(&filters, 3))
            .await
            .unwrap();
        assert_eq!(keys(&batch), ["1", "2", "3", "4"]);
        assert!(!batch.exhausted);
        assert_eq!(*provider.calls.lock(), [None, Some(Cursor("a".into()))]);
    }

    #[tokio::test]
    async fn drops_duplicates_and_filtered_items() {
        let provider = ScriptedProvider::new(vec![
            page(&["1", "2", "1"], Some("a")),
            page(&["2", "3"], None),
        ]);
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::from_rules(&[FilterRule {
            id: "r".into(),
            kind: FilterRuleKind::Creator,
            value: "creator_3".into(),
            provider: None,
            created_at: 0,
        }]);
        let mut s = stream(FeedSource::ForYou);
        let batch = s
            .next_batch(&provider, &session, ctx(&filters, 10))
            .await
            .unwrap();
        assert_eq!(keys(&batch), ["1", "2"]);
        assert_eq!(batch.filtered, [FilterReason::Creator("creator_3".into())]);
        assert!(batch.exhausted);
    }

    #[tokio::test]
    async fn shared_seen_prevents_cross_feed_duplicates() {
        let shared = SharedSeen::default();
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::default();

        let first = ScriptedProvider::new(vec![page(&["1", "2"], None)]);
        let second = ScriptedProvider::new(vec![page(&["2", "3"], None)]);
        let mut a = stream(FeedSource::ForYou);
        let mut b = stream(FeedSource::ForYou);
        let ctx = BatchContext {
            shared: Some(&shared),
            ..ctx(&filters, 10)
        };
        let batch_a = a.next_batch(&first, &session, ctx).await.unwrap();
        let batch_b = b.next_batch(&second, &session, ctx).await.unwrap();
        assert_eq!(keys(&batch_a), ["1", "2"]);
        assert_eq!(keys(&batch_b), ["3"]);
        assert_eq!(batch_b.filtered, [FilterReason::Duplicate]);
    }

    #[tokio::test]
    async fn a_feed_may_show_its_own_items_again_after_a_refresh() {
        let shared = SharedSeen::default();
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::default();
        let provider =
            ScriptedProvider::new(vec![page(&["1", "2"], None), page(&["1", "2"], None)]);
        let mut feed = stream(FeedSource::ForYou);
        let ctx = BatchContext {
            shared: Some(&shared),
            ..ctx(&filters, 10)
        };
        feed.next_batch(&provider, &session, ctx).await.unwrap();
        feed.reset();
        let again = feed.next_batch(&provider, &session, ctx).await.unwrap();
        assert_eq!(keys(&again), ["1", "2"]);

        // Once released, another feed may take them.
        let other_provider = ScriptedProvider::new(vec![page(&["1"], None)]);
        let mut other = stream(FeedSource::ForYou);
        shared.release(feed.config().id);
        let taken = other
            .next_batch(&other_provider, &session, ctx)
            .await
            .unwrap();
        assert_eq!(keys(&taken), ["1"]);
    }

    #[tokio::test]
    async fn stale_pages_exhaust_the_feed() {
        let provider = ScriptedProvider::new(vec![
            page(&["1"], Some("a")),
            page(&["1"], Some("b")),
            page(&["1"], Some("c")),
            page(&["1"], Some("d")),
        ]);
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::default();
        let mut s = stream(FeedSource::ForYou);
        let batch = s
            .next_batch(&provider, &session, ctx(&filters, 5))
            .await
            .unwrap();
        assert_eq!(keys(&batch), ["1"]);
        assert!(batch.exhausted);
        assert!(s.is_exhausted());
    }

    #[tokio::test]
    async fn errors_keep_cursor_and_partial_results_are_returned() {
        let provider = ScriptedProvider::new(vec![
            page(&["1"], Some("a")),
            Err(ProviderError::network("offline")),
            Err(ProviderError::network("offline")),
            page(&["2"], None),
        ]);
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::default();
        let mut s = stream(FeedSource::ForYou);

        let batch = s
            .next_batch(&provider, &session, ctx(&filters, 5))
            .await
            .unwrap();
        assert_eq!(keys(&batch), ["1"]);

        let err = s
            .next_batch(&provider, &session, ctx(&filters, 5))
            .await
            .unwrap_err();
        assert_eq!(err, ProviderError::network("offline"));

        let batch = s
            .next_batch(&provider, &session, ctx(&filters, 5))
            .await
            .unwrap();
        assert_eq!(keys(&batch), ["2"]);
        let calls = provider.calls.lock();
        assert_eq!(calls[1..].to_vec(), vec![Some(Cursor("a".into())); 3]);
    }

    #[tokio::test]
    async fn rejects_sources_that_need_an_account() {
        let provider = ScriptedProvider::new(vec![]);
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::default();
        let mut s = stream(FeedSource::Following);
        let err = s
            .next_batch(&provider, &session, ctx(&filters, 5))
            .await
            .unwrap_err();
        assert_eq!(err, ProviderError::AuthRequired);

        let mut s = stream(FeedSource::Search { query: "x".into() });
        let err = s
            .next_batch(&provider, &session, ctx(&filters, 5))
            .await
            .unwrap_err();
        assert!(matches!(err, ProviderError::Unsupported { .. }));
    }

    #[tokio::test]
    async fn reset_starts_from_the_first_page() {
        let provider = ScriptedProvider::new(vec![page(&["1"], Some("a")), page(&["1"], None)]);
        let session = guest_session(Arc::new(StaticHttp::default()));
        let filters = FilterSet::default();
        let mut s = stream(FeedSource::ForYou);
        s.next_batch(&provider, &session, ctx(&filters, 1))
            .await
            .unwrap();
        s.reset();
        let batch = s
            .next_batch(&provider, &session, ctx(&filters, 1))
            .await
            .unwrap();
        assert_eq!(keys(&batch), ["1"]);
        assert_eq!(*provider.calls.lock(), [None, None]);
    }
}
