//! Instagram adapter tests against recorded (anonymized) responses.

mod common;

use std::sync::Arc;

use common::fixture;
use doomscroll_core::ProviderError;
use doomscroll_core::model::Media;
use doomscroll_core::provider::Provider;
use doomscroll_core::source::FeedSource;
use doomscroll_core::testing::{StaticBridge, StaticHttp, bridge_session};
use doomscroll_core::transport::{Body, HttpRequest, HttpResponse};
use doomscroll_providers::instagram::{DISCOVER_SCRIPT, Instagram};
use pretty_assertions::assert_eq;
use serde_json::json;

/// What `discover.js` answers when it finds the Reels query.
fn found_query(doc_id: &str) -> serde_json::Value {
    json!({
        "docId": doc_id,
        "name": "PolarisClipsTabDesktopPaginationQuery",
        "arguments": ["after", "before", "data", "first", "last"],
        "found": "modules",
    })
}

fn form_of(request: &HttpRequest) -> &[(String, String)] {
    let Some(Body::Form(form)) = &request.body else {
        panic!("expected a form body")
    };
    form
}

fn field<'a>(form: &'a [(String, String)], key: &str) -> &'a str {
    form.iter()
        .find(|(k, _)| k == key)
        .map_or_else(|| panic!("no {key} in {form:?}"), |(_, v)| v.as_str())
}

fn variables_of(request: &HttpRequest) -> serde_json::Value {
    serde_json::from_str(field(form_of(request), "variables")).unwrap()
}

#[tokio::test]
async fn parses_the_reels_feed() {
    let bridge = Arc::new(
        StaticBridge::new(
            StaticHttp::default().respond("/graphql/query", fixture("instagram/clips_tab.json")),
        )
        .evaluates_to(Ok(found_query("1111"))),
    );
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

    assert_eq!(bridge.evaluated(), [DISCOVER_SCRIPT]);
    let request = &bridge.http.requests()[0];
    assert_eq!(
        request.url.as_str(),
        "https://www.instagram.com/graphql/query"
    );
    let form = form_of(request);
    assert_eq!(field(form, "doc_id"), "1111");
    assert_eq!(
        field(form, "fb_api_req_friendly_name"),
        "PolarisClipsTabDesktopPaginationQuery"
    );
    assert_eq!(
        variables_of(request),
        json!({
            "after": null,
            "before": null,
            "data": { "container_module": "clips_tab_desktop_page" },
            "first": 12,
            "last": null,
        })
    );
}

#[tokio::test]
async fn pages_on_with_the_same_query_and_its_cursor() {
    let bridge = Arc::new(
        StaticBridge::new(
            StaticHttp::default()
                .respond("/graphql/query", fixture("instagram/clips_tab.json"))
                .respond("/graphql/query", fixture("instagram/clips_tab.json")),
        )
        .evaluates_to(Ok(found_query("1111"))),
    );
    let session = bridge_session(bridge.clone());
    let instagram = Instagram::new();
    let first = instagram
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    instagram
        .fetch_page(&session, &FeedSource::ForYou, first.next.as_ref())
        .await
        .unwrap();

    // The page is asked once; the second page uses the same query.
    assert_eq!(bridge.evaluated().len(), 1);
    let second = &bridge.http.requests()[1];
    assert_eq!(field(form_of(second), "doc_id"), "1111");
    assert_eq!(variables_of(second)["after"], "NEXT-CURSOR");
}

#[tokio::test]
async fn keeps_the_query_for_the_next_feed() {
    let bridge = Arc::new(
        StaticBridge::new(
            StaticHttp::default()
                .respond("/graphql/query", fixture("instagram/clips_tab.json"))
                .respond("/graphql/query", fixture("instagram/clips_tab.json")),
        )
        .evaluates_to(Ok(found_query("1111"))),
    );
    let session = bridge_session(bridge.clone());
    let instagram = Instagram::new();
    for _ in 0..2 {
        instagram
            .fetch_page(&session, &FeedSource::ForYou, None)
            .await
            .unwrap();
    }
    assert_eq!(bridge.evaluated().len(), 1);
}

#[tokio::test]
async fn looks_for_the_query_again_when_it_fails() {
    let retired = r#"{"data":null,"errors":[{"message":"Query not found","severity":"CRITICAL"}]}"#;
    let bridge = Arc::new(
        StaticBridge::new(
            StaticHttp::default()
                .respond("/graphql/query", retired)
                .respond("/graphql/query", fixture("instagram/clips_tab.json"))
                .respond("/graphql/query", fixture("instagram/clips_tab.json")),
        )
        .evaluates_to(Ok(found_query("1111")))
        .evaluates_to(Ok(found_query("2222"))),
    );
    let session = bridge_session(bridge.clone());
    let instagram = Instagram::new();
    let page = instagram
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    assert_eq!(page.items.len(), 2);
    instagram
        .fetch_page(&session, &FeedSource::ForYou, page.next.as_ref())
        .await
        .unwrap();

    let requests = bridge.http.requests();
    assert_eq!(field(form_of(&requests[0]), "doc_id"), "1111");
    assert_eq!(field(form_of(&requests[1]), "doc_id"), "2222");
    // The next page goes on with the query that worked, without looking.
    assert_eq!(field(form_of(&requests[2]), "doc_id"), "2222");
    assert_eq!(bridge.evaluated().len(), 2);
}

#[tokio::test]
async fn says_instagram_changed_when_the_query_keeps_failing() {
    let retired = r#"{"data":null,"errors":[{"message":"Query not found"}]}"#;
    let bridge = Arc::new(
        StaticBridge::new(StaticHttp::default().respond("/graphql/query", retired))
            .evaluates_to(Ok(found_query("1111")))
            .evaluates_to(Ok(found_query("1111"))),
    );
    let session = bridge_session(bridge.clone());
    let error = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(
        matches!(&error, ProviderError::Parse { message } if message.contains("Query not found")),
        "{error:?}"
    );
    // Asked again once, not in a loop.
    assert_eq!(bridge.evaluated().len(), 2);
    assert_eq!(bridge.http.requests().len(), 1);
}

#[tokio::test]
async fn says_instagram_changed_when_the_query_is_not_on_the_page() {
    let bridge = Arc::new(
        StaticBridge::new(StaticHttp::default()).evaluates_to(Ok(json!({
            "docId": null,
            "name": null,
            "arguments": null,
            "found": null,
            "tried": { "modules": ["PolarisClipsTabDesktopPaginationQuery"], "bundles": 31 },
        }))),
    );
    let session = bridge_session(bridge.clone());
    let error = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(
        matches!(&error, ProviderError::Parse { message } if message.contains("\"bundles\":31")),
        "{error:?}"
    );
    assert!(bridge.http.requests().is_empty());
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
    let bridge = Arc::new(
        StaticBridge::new(StaticHttp::default().respond(
            "/graphql/query",
            "<!DOCTYPE html><html>Login • Instagram</html>",
        ))
        .evaluates_to(Ok(found_query("1111"))),
    );
    let session = bridge_session(bridge);
    let error = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert_eq!(error, ProviderError::SessionExpired);
}

#[tokio::test]
async fn login_required_status_means_the_session_expired() {
    let bridge = Arc::new(
        StaticBridge::new(StaticHttp::default().respond_with(
            "/graphql/query",
            Ok(HttpResponse {
                status: 401,
                headers: vec![],
                body: r#"{"message":"login_required","status":"fail"}"#.into(),
            }),
        ))
        .evaluates_to(Ok(found_query("1111"))),
    );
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
