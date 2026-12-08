//! YouTube Shorts adapter tests against recorded (anonymized) responses.

mod common;

use std::sync::Arc;

use common::{fixture, live_enabled, live_session};
use doomscroll_core::model::Media;
use doomscroll_core::provider::Provider;
use doomscroll_core::source::FeedSource;
use doomscroll_core::testing::{StaticHttp, guest_session};
use doomscroll_core::transport::Body;
use doomscroll_core::{ProviderError, ProviderId};
use doomscroll_providers::youtube::YouTube;
use pretty_assertions::assert_eq;

fn ids(items: &[doomscroll_core::model::FeedItem]) -> Vec<&str> {
    items.iter().map(|i| i.id.as_str()).collect()
}

#[tokio::test]
async fn for_you_feed_starts_a_sequence_and_enriches_items() {
    let http = Arc::new(
        StaticHttp::default()
            .respond("reel/reel_item_watch", fixture("youtube/seedless.json"))
            .respond("reel/reel_watch_sequence", fixture("youtube/sequence.json"))
            .respond("reel/reel_item_watch", fixture("youtube/item.json"))
            .respond("reel/reel_item_watch", "{}")
            .respond("reel/reel_item_watch", "{}"),
    );
    let session = guest_session(http.clone());
    let provider = YouTube::new();

    let page = provider
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    assert_eq!(
        ids(&page.items),
        ["AAAAAAAAAA1", "BBBBBBBBBB2", "CCCCCCCCCC3"]
    );
    assert!(page.next.is_some());

    let first = &page.items[0];
    assert_eq!(first.key.as_str(), "youtube:AAAAAAAAAA1");
    assert_eq!(first.provider, ProviderId::YouTube);
    assert_eq!(
        first.permalink,
        "https://www.youtube.com/shorts/AAAAAAAAAA1"
    );
    assert_eq!(first.caption, "Painting a mural in 60 seconds #art #DIY");
    assert_eq!(first.hashtags, ["art", "diy"]);
    assert_eq!(first.author.handle, "SampleChannel");
    assert_eq!(first.author.id, "UCsamplechannel0000000001");
    assert_eq!(first.stats.likes, Some(2_700_000));
    assert_eq!(first.stats.comments, Some(11_392));
    assert!(first.created_at.is_some());
    assert_eq!(
        first.media,
        Media::Embed {
            video_id: "AAAAAAAAAA1".into()
        }
    );
    // items without details still render with what the feed told us
    assert_eq!(page.items[2].author.handle, "");
    assert_eq!(
        page.items[2].thumbnail.as_ref().unwrap().url.as_str(),
        "https://i.ytimg.com/vi/CCCCCCCCCC3/oar2.jpg"
    );

    let requests = http.requests();
    let Some(Body::Json(body)) = &requests[0].body else {
        panic!("expected a JSON body")
    };
    assert_eq!(body["inputType"], "REEL_WATCH_INPUT_TYPE_SEEDLESS");
    assert_eq!(body["context"]["client"]["clientName"], "WEB");
    let Some(Body::Json(body)) = &requests[1].body else {
        panic!("expected a JSON body")
    };
    assert_eq!(body["sequenceParams"], "SEQ-TOKEN-1");
}

#[tokio::test]
async fn for_you_feed_continues_with_the_sequence_token() {
    let http = Arc::new(
        StaticHttp::default()
            .respond("reel/reel_item_watch", fixture("youtube/seedless.json"))
            .respond("reel/reel_watch_sequence", fixture("youtube/sequence.json"))
            .respond("reel/reel_item_watch", "{}")
            .respond("reel/reel_item_watch", "{}")
            .respond("reel/reel_item_watch", "{}")
            .respond("reel/reel_watch_sequence", r#"{ "entries": [] }"#),
    );
    let session = guest_session(http.clone());
    let provider = YouTube::new();
    let page = provider
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    let page = provider
        .fetch_page(&session, &FeedSource::ForYou, page.next.as_ref())
        .await
        .unwrap();
    assert!(page.items.is_empty());
    assert!(page.next.is_none());

    let last = http.requests().pop().unwrap();
    let Some(Body::Json(body)) = last.body else {
        panic!("expected a JSON body")
    };
    assert_eq!(body["sequenceParams"], "SEQ-TOKEN-2");
}

#[tokio::test]
async fn hashtag_feed_resolves_and_pages_through_the_grid() {
    let http = Arc::new(
        StaticHttp::default()
            .respond("navigation/resolve_url", fixture("youtube/resolve.json"))
            .respond("browse", fixture("youtube/browse.json"))
            .respond("reel/reel_item_watch", "{}")
            .respond("reel/reel_item_watch", "{}")
            .respond("browse", fixture("youtube/browse_continuation.json"))
            .respond("reel/reel_item_watch", "{}"),
    );
    let session = guest_session(http.clone());
    let provider = YouTube::new();
    let source = FeedSource::Hashtag { tag: "cats".into() };

    let page = provider.fetch_page(&session, &source, None).await.unwrap();
    assert_eq!(ids(&page.items), ["DDDDDDDDDD4", "EEEEEEEEEE5"]);
    assert_eq!(page.items[0].caption, "Cat meets cucumber #cats");
    assert_eq!(page.items[0].stats.views, Some(6_800_000));
    // falls back to the accessibility text for the title
    assert_eq!(page.items[1].caption, "Sleepy kitten");
    assert_eq!(page.items[1].stats.views, Some(47_000_000));

    let page = provider
        .fetch_page(&session, &source, page.next.as_ref())
        .await
        .unwrap();
    assert_eq!(ids(&page.items), ["FFFFFFFFFF6"]);
    assert!(page.next.is_none());

    let requests = http.requests();
    let Some(Body::Json(resolve)) = &requests[0].body else {
        panic!("expected a JSON body")
    };
    assert_eq!(
        resolve["url"],
        "https://www.youtube.com/hashtag/cats/shorts"
    );
    let Some(Body::Json(browse)) = &requests[1].body else {
        panic!("expected a JSON body")
    };
    assert_eq!(browse["browseId"], "FEhashtag");
    let Some(Body::Json(continuation)) = &requests[4].body else {
        panic!("expected a JSON body")
    };
    assert_eq!(continuation["continuation"], "BROWSE-TOKEN-2");
}

#[tokio::test]
async fn search_feed_filters_to_shorts() {
    let http = Arc::new(
        StaticHttp::default()
            .respond("search", fixture("youtube/search.json"))
            .respond("reel/reel_item_watch", "{}"),
    );
    let session = guest_session(http.clone());
    let page = YouTube::new()
        .fetch_page(
            &session,
            &FeedSource::Search {
                query: "cats".into(),
            },
            None,
        )
        .await
        .unwrap();
    assert_eq!(ids(&page.items), ["GGGGGGGGGG7"]);
    assert_eq!(page.items[0].stats.views, Some(26_000));
    assert!(page.next.is_some());
}

#[tokio::test]
async fn search_understands_the_classic_layout_and_skips_long_videos() {
    let http = Arc::new(
        StaticHttp::default()
            .respond("search", fixture("youtube/search_classic.json"))
            .respond("reel/reel_item_watch", "{}"),
    );
    let session = guest_session(http);
    let page = YouTube::new()
        .fetch_page(
            &session,
            &FeedSource::Search {
                query: "cooking".into(),
            },
            None,
        )
        .await
        .unwrap();
    assert_eq!(ids(&page.items), ["HHHHHHHHHH8"]);
    assert_eq!(
        page.items[0].caption,
        "Egg paratha on a clay stove #cooking"
    );
    assert_eq!(page.items[0].stats.views, Some(332_255));
}

#[tokio::test]
async fn unknown_creators_are_reported_as_not_found() {
    let http = Arc::new(StaticHttp::default().respond("navigation/resolve_url", "{}"));
    let session = guest_session(http);
    let error = YouTube::new()
        .fetch_page(
            &session,
            &FeedSource::Creator {
                handle: "@nobody".into(),
            },
            None,
        )
        .await
        .unwrap_err();
    assert_eq!(
        error,
        ProviderError::NotFound {
            what: "nobody".into()
        }
    );
}

#[tokio::test]
async fn api_errors_are_surfaced() {
    let http = Arc::new(StaticHttp::default().respond(
        "reel/reel_item_watch",
        r#"{ "error": { "code": 400, "message": "Request contains an invalid argument." } }"#,
    ));
    let session = guest_session(http);
    let error = YouTube::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(
        matches!(error, ProviderError::Parse { message } if message.contains("invalid argument"))
    );
}

/// Canary against the real API (`DOOMSCROLL_LIVE_TESTS=1`).
#[tokio::test]
async fn live_for_you_and_hashtag_feeds() {
    if !live_enabled() {
        return;
    }
    let session = live_session();
    let provider = YouTube::new();
    for source in [
        FeedSource::ForYou,
        FeedSource::Hashtag { tag: "cats".into() },
        FeedSource::Search {
            query: "cooking".into(),
        },
    ] {
        let page = provider.fetch_page(&session, &source, None).await.unwrap();
        assert!(!page.items.is_empty(), "{source:?} returned no items");
        assert!(
            page.items.iter().any(|i| !i.author.handle.is_empty()),
            "{source:?}: no item had details"
        );
        let next = provider
            .fetch_page(&session, &source, page.next.as_ref())
            .await
            .unwrap();
        assert!(!next.items.is_empty(), "{source:?}: second page was empty");
    }
}
