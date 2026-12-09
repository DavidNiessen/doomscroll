//! Instagram adapter tests against recorded (anonymized) responses.

mod common;

use std::sync::Arc;

use common::fixture;
use doomscroll_core::ProviderError;
use doomscroll_core::model::Media;
use doomscroll_core::provider::Provider;
use doomscroll_core::source::FeedSource;
use doomscroll_core::testing::{StaticBridge, StaticHttp, bridge_session};
use doomscroll_core::transport::{Body, HttpResponse};
use doomscroll_providers::instagram::Instagram;
use pretty_assertions::assert_eq;

#[tokio::test]
async fn parses_the_reels_feed() {
    let bridge = Arc::new(StaticBridge::new(StaticHttp::default().respond(
        "/api/v1/clips/discover/",
        fixture("instagram/clips_discover.json"),
    )));
    let session = bridge_session(bridge.clone());
    let page = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    assert_eq!(page.items.len(), 2);
    assert!(page.next.is_some());

    let reel = &page.items[0];
    assert_eq!(reel.key.as_str(), "instagram:3500000000000000001");
    assert_eq!(reel.permalink, "https://www.instagram.com/reel/Csample001/");
    assert_eq!(reel.author.handle, "sample_reeler");
    assert_eq!(reel.hashtags, ["travel", "sunset"]);
    assert_eq!(reel.stats.views, Some(120_345));
    assert_eq!(reel.duration_ms, Some(14_533));
    assert_eq!(reel.music.as_ref().unwrap().artist, "The Samples");
    assert_eq!(
        reel.thumbnail.as_ref().unwrap().url.as_str(),
        "https://scontent.cdninstagram.com/v/sample-1080.jpg"
    );
    let Media::Video { variants } = &reel.media else {
        panic!("expected a video")
    };
    assert_eq!(variants.len(), 2); // duplicates removed
    assert_eq!(variants[0].width, Some(720));

    let ad = &page.items[1];
    assert!(ad.sponsored);
    assert_eq!(ad.caption, "");
    assert_eq!(ad.author.id, "456");
    assert_eq!(ad.music.as_ref().unwrap().title, "Original audio");

    let request = &bridge.http.requests()[0];
    let Some(Body::Form(form)) = &request.body else {
        panic!("expected a form body")
    };
    assert!(form.contains(&("page_size".into(), "12".into())));
}

#[tokio::test]
async fn creator_feed_resolves_the_user_and_ends() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond(
                "/api/v1/users/web_profile_info/",
                fixture("instagram/profile.json"),
            )
            .respond(
                "/api/v1/clips/user/",
                fixture("instagram/clips_user_last.json"),
            ),
    ));
    let session = bridge_session(bridge.clone());
    let page = Instagram::new()
        .fetch_page(
            &session,
            &FeedSource::Creator {
                handle: "sample_reeler".into(),
            },
            None,
        )
        .await
        .unwrap();
    assert_eq!(page.items.len(), 1);
    assert!(page.next.is_none());
    let Media::Images { images, .. } = &page.items[0].media else {
        panic!("expected a photo carousel")
    };
    assert_eq!(images.len(), 2);

    let requests = bridge.http.requests();
    assert!(requests[0].url.as_str().contains("username=sample_reeler"));
    let Some(Body::Form(form)) = &requests[1].body else {
        panic!("expected a form body")
    };
    assert!(form.contains(&("target_user_id".into(), "123".into())));
}

#[tokio::test]
async fn login_pages_mean_the_session_expired() {
    let bridge = Arc::new(StaticBridge::new(StaticHttp::default().respond(
        "/api/v1/clips/discover/",
        "<!DOCTYPE html><html>Login • Instagram</html>",
    )));
    let session = bridge_session(bridge);
    let error = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert_eq!(error, ProviderError::SessionExpired);
}

#[tokio::test]
async fn login_required_status_means_the_session_expired() {
    let bridge = Arc::new(StaticBridge::new(StaticHttp::default().respond_with(
        "/api/v1/clips/discover/",
        Ok(HttpResponse {
            status: 401,
            headers: vec![],
            body: r#"{"message":"login_required","status":"fail"}"#.into(),
        }),
    )));
    let session = bridge_session(bridge);
    let error = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert_eq!(error, ProviderError::SessionExpired);
}

#[tokio::test]
async fn says_instagram_changed_when_an_endpoint_is_gone() {
    // Instagram answers a request its web client no longer makes with its
    // "Page Not Found" page, and a 429 that is no rate limit.
    let bridge = Arc::new(StaticBridge::new(StaticHttp::default().respond_with(
        "/api/v1/tags/",
        Ok(HttpResponse {
            status: 429,
            headers: vec![],
            body:
                "<!DOCTYPE html><html><head><title>Page Not Found &bull; Instagram</title>".into(),
        }),
    )));
    let session = bridge_session(bridge);
    let error = Instagram::new()
        .fetch_page(
            &session,
            &FeedSource::Hashtag {
                tag: "travel".into(),
            },
            None,
        )
        .await
        .unwrap_err();
    assert!(
        matches!(&error, ProviderError::Parse { message } if message.contains("/api/v1/tags/")),
        "{error:?}"
    );
}
