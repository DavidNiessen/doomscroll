//! TikTok adapter tests against recorded (anonymized) responses.

mod common;

use std::sync::Arc;

use common::fixture;
use doomscroll_core::model::Media;
use doomscroll_core::provider::Provider;
use doomscroll_core::source::FeedSource;
use doomscroll_core::testing::{StaticBridge, StaticHttp, bridge_session, guest_session};
use doomscroll_core::transport::BridgeTransport;
use doomscroll_core::{ProviderError, ProviderId};
use doomscroll_providers::tiktok::{CHECK_SCRIPT, PREPARE_SCRIPT, TikTok};
use pretty_assertions::assert_eq;
use serde_json::json;

#[tokio::test]
async fn parses_the_recommendation_feed() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond(
                "/api/recommend/item_list/",
                fixture("tiktok/recommend.json"),
            )
            .respond(
                "/api/recommend/item_list/",
                fixture("tiktok/recommend.json"),
            ),
    ));
    let session = bridge_session(bridge.clone());
    let provider = TikTok::new();

    let page = provider
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    // the item without media is skipped, the ad is kept (filters decide)
    assert_eq!(page.items.len(), 3);
    let video = &page.items[0];
    assert_eq!(video.key.as_str(), "tiktok:7400000000000000001");
    assert_eq!(video.provider, ProviderId::TikTok);
    assert_eq!(
        video.permalink,
        "https://www.tiktok.com/@sample.creator/video/7400000000000000001"
    );
    assert_eq!(video.author.handle, "sample.creator");
    assert_eq!(video.author.display_name, "Sample Creator");
    assert!(video.author.verified);
    assert_eq!(video.hashtags, ["fyp", "morningroutine"]);
    assert_eq!(video.stats.likes, Some(123_456)); // exact statsV2 wins
    assert_eq!(video.stats.views, Some(2_512_345));
    assert_eq!(video.created_at, Some(1_765_000_000_000));
    assert_eq!(video.duration_ms, Some(23_000));
    assert_eq!(video.music.as_ref().unwrap().title, "original sound");
    let Media::Video { variants } = &video.media else {
        panic!("expected a video")
    };
    // best bitrate first, codecs normalized, playAddr appended
    let codecs: Vec<_> = variants.iter().map(|v| v.codec.as_deref()).collect();
    assert_eq!(codecs, [Some("h265"), Some("h264"), None]);
    assert_eq!(variants[0].width, Some(1080));
    assert!((video.aspect_ratio.unwrap() - 0.5625).abs() < 1e-6);

    let photos = &page.items[1];
    let Media::Images { images, audio } = &photos.media else {
        panic!("expected images")
    };
    assert_eq!(images.len(), 2);
    assert!(audio.is_some());
    assert_eq!(photos.created_at, Some(1_765_000_100_000));

    assert!(page.items[2].sponsored);

    // the recommendation feed keeps going while TikTok has more
    let next = provider
        .fetch_page(&session, &FeedSource::ForYou, page.next.as_ref())
        .await
        .unwrap();
    assert_eq!(next.items.len(), 3);

    let requests = bridge.http.requests();
    assert!(requests[0].url.as_str().contains("pullType=1"));
    assert!(requests[1].url.as_str().contains("pullType=2"));
    assert!(requests[0].url.as_str().contains("aid=1988"));
    assert_eq!(bridge.prepare_scripts()[0].as_deref(), Some(PREPARE_SCRIPT));
    // Sent like TikTok's own client, so its security SDK signs them.
    assert!(
        bridge
            .transports()
            .iter()
            .all(|transport| *transport == BridgeTransport::Fetch)
    );
}

#[tokio::test]
async fn hashtag_feed_resolves_the_challenge_and_paginates() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond(
                "/api/challenge/detail/",
                fixture("tiktok/challenge_detail.json"),
            )
            .respond(
                "/api/challenge/item_list/",
                fixture("tiktok/challenge_items.json"),
            ),
    ));
    let session = bridge_session(bridge.clone());
    let page = TikTok::new()
        .fetch_page(&session, &FeedSource::Hashtag { tag: "cats".into() }, None)
        .await
        .unwrap();
    assert_eq!(page.items.len(), 1);
    assert!(page.next.is_some());
    let requests = bridge.http.requests();
    assert!(requests[0].url.as_str().contains("challengeName=cats"));
    assert!(requests[1].url.as_str().contains("challengeID=1234567"));
    assert!(requests[1].url.as_str().contains("cursor=0"));
}

#[tokio::test]
async fn creator_feed_reads_the_creator_from_their_profile_page() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond("/@cat.owner", fixture("tiktok/profile.html"))
            .respond(
                "/api/post/item_list/",
                fixture("tiktok/challenge_items.json"),
            ),
    ));
    let session = bridge_session(bridge.clone());
    let page = TikTok::new()
        .fetch_page(
            &session,
            &FeedSource::Creator {
                handle: "cat.owner".into(),
            },
            None,
        )
        .await
        .unwrap();
    assert_eq!(page.items.len(), 1);

    let requests = bridge.http.requests();
    // The profile is asked for like a browser opening it, untouched by the
    // script that prepares API requests.
    assert_eq!(
        requests[0].url.as_str(),
        "https://www.tiktok.com/@cat.owner"
    );
    assert!(
        requests[0]
            .headers
            .iter()
            .any(|(name, value)| name == "accept" && value.starts_with("text/html"))
    );
    assert_eq!(
        bridge.prepare_scripts(),
        [None, Some(PREPARE_SCRIPT.to_owned())]
    );
    let posts = requests[1].url.as_str();
    assert!(posts.contains("secUid=MS4wLjABAAAAsample"), "{posts}");
    assert!(posts.contains("cursor=0"), "{posts}");
    assert!(posts.contains("needPinnedItemIds=true"), "{posts}");
}

#[tokio::test]
async fn creator_feed_reports_unknown_users() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default().respond("/@nobody", fixture("tiktok/profile_not_found.html")),
    ));
    let session = bridge_session(bridge);
    let error = TikTok::new()
        .fetch_page(
            &session,
            &FeedSource::Creator {
                handle: "nobody".into(),
            },
            None,
        )
        .await
        .unwrap_err();
    assert!(matches!(error, ProviderError::NotFound { .. }));
}

#[tokio::test]
async fn empty_responses_are_reported_as_refusals() {
    let bridge = Arc::new(
        StaticBridge::new(StaticHttp::default().respond("/api/recommend/item_list/", ""))
            .evaluates_to(Ok(
                json!({ "verification": false, "sdk": false, "signatures": [] }),
            )),
    );
    let session = bridge_session(bridge.clone());
    let error = TikTok::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(matches!(error, ProviderError::Refused { .. }), "{error:?}");
    // The page was asked whether it shows a check.
    assert_eq!(bridge.evaluated(), [CHECK_SCRIPT]);
}

#[tokio::test]
async fn a_refusal_while_the_page_shows_a_check_asks_for_verification() {
    let bridge = Arc::new(
        StaticBridge::new(StaticHttp::default().respond("/api/recommend/item_list/", "{}"))
            .evaluates_to(Ok(json!({ "verification": true }))),
    );
    let session = bridge_session(bridge);
    let error = TikTok::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(
        matches!(error, ProviderError::Challenge { .. }),
        "{error:?}"
    );
}

#[tokio::test]
async fn a_refused_lookup_stays_a_refusal_when_the_page_cannot_be_checked() {
    let bridge = Arc::new(
        StaticBridge::new(
            StaticHttp::default().respond("/api/challenge/detail/", r#"{"statusCode":0}"#),
        )
        .evaluates_to(Err(ProviderError::bridge("the page did not answer"))),
    );
    let session = bridge_session(bridge);
    let error = TikTok::new()
        .fetch_page(
            &session,
            &FeedSource::Hashtag {
                tag: "cooking".into(),
            },
            None,
        )
        .await
        .unwrap_err();
    assert!(matches!(error, ProviderError::Refused { .. }), "{error:?}");
}

#[tokio::test]
async fn a_captcha_status_asks_for_verification_without_looking_at_the_page() {
    let bridge = Arc::new(StaticBridge::new(StaticHttp::default().respond(
        "/api/recommend/item_list/",
        r#"{"statusCode":10000,"statusMsg":"Please verify"}"#,
    )));
    let session = bridge_session(bridge.clone());
    let error = TikTok::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(
        matches!(error, ProviderError::Challenge { .. }),
        "{error:?}"
    );
    assert!(bridge.evaluated().is_empty());
}

#[tokio::test]
async fn requires_a_bridge_session() {
    let session = guest_session(Arc::new(StaticHttp::default()));
    let error = TikTok::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(matches!(error, ProviderError::Bridge { .. }));
}
