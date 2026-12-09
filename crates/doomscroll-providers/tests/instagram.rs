//! Instagram adapter tests against recorded (anonymized) responses.

mod common;

use std::sync::Arc;

use common::fixture;
use doomscroll_core::model::Media;
use doomscroll_core::provider::Provider;
use doomscroll_core::source::FeedSource;
use doomscroll_core::testing::{StaticBridge, StaticHttp, bridge_session};
use doomscroll_core::transport::{Body, HttpRequest, HttpResponse, Session, SessionIdentity};
use doomscroll_core::{AccountId, ProviderError};
use doomscroll_providers::instagram::{Instagram, PREPARE_SCRIPT};
use pretty_assertions::assert_eq;
use serde_json::json;

/// A Reels page whose query has the number `doc_id`, for the account or
/// visitor `actor`, with or without the query's first answer.
fn reels_page(doc_id: &str, actor: &str, with_answer: bool) -> String {
    let script = |json: serde_json::Value| {
        format!(r#"<script type="application/json" data-sjs>{json}</script>"#)
    };
    let mut html = String::from("<!DOCTYPE html><html><head><title>Instagram</title></head><body>");
    html.push_str(&script(
        json!({ "require": [["CometPlatformRootClient", "initialize", [], [{
        "expectedPreloaders": [{
            "actorID": actor,
            "preloaderID": "adp_Reels_1",
            "queryID": doc_id,
            "variables": { "data": { "container_module": "clips_tab_desktop_page" }, "first": 2 },
            "queryName": "PolarisClipsTabDesktopContainerQuery",
        }],
    }]]] }),
    ));
    if with_answer {
        let answer: serde_json::Value =
            serde_json::from_str(&fixture("instagram/clips_tab.json")).unwrap();
        html.push_str(&script(
            json!({ "require": [["RelayPrefetchedStreamCache", "next", [], [
            "adp_Reels_1", { "__bbox": { "complete": true, "result": answer } },
        ]]] }),
        ));
    }
    html.push_str("</body></html>");
    html
}

/// The session of an account, with requests going through `bridge`.
fn account_session(bridge: Arc<StaticBridge>) -> Session {
    Session {
        identity: SessionIdentity::Account(AccountId::new()),
        ..bridge_session(bridge)
    }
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
async fn reads_the_first_reels_from_the_reels_page() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default().respond("/reels/", fixture("instagram/reels.html")),
    ));
    let session = account_session(bridge.clone());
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

    // The page alone was asked for, the way a browser opens it: nothing
    // run in the hidden page, no API headers.
    let requests = bridge.http.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].url.as_str(), "https://www.instagram.com/reels/");
    assert!(
        requests[0]
            .headers
            .iter()
            .any(|(name, value)| name == "accept" && value.starts_with("text/html"))
    );
    assert_eq!(bridge.prepare_scripts(), [None]);
    assert!(bridge.evaluated().is_empty());
}

#[tokio::test]
async fn pages_on_with_the_pages_query_and_its_cursor() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond("/reels/", fixture("instagram/reels.html"))
            .respond("/graphql/query", fixture("instagram/clips_tab.json")),
    ));
    let session = account_session(bridge.clone());
    let instagram = Instagram::new();
    let first = instagram
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    let second = instagram
        .fetch_page(&session, &FeedSource::ForYou, first.next.as_ref())
        .await
        .unwrap();
    assert_eq!(second.items.len(), 2);

    let request = &bridge.http.requests()[1];
    assert_eq!(
        request.url.as_str(),
        "https://www.instagram.com/graphql/query"
    );
    let form = form_of(request);
    assert_eq!(field(form, "doc_id"), "29000000000000001");
    assert_eq!(
        field(form, "fb_api_req_friendly_name"),
        "PolarisClipsTabDesktopContainerQuery"
    );
    // The page's own variables, every flag of them, and the cursor.
    assert_eq!(
        variables_of(request),
        json!({
            "after": "NEXT-CURSOR",
            "data": { "container_module": "clips_tab_desktop_page" },
            "first": 2,
            "useChannelsPagination": false,
            "__relay_internal__pv__PolarisReelsRecoDebugOverlayEnabledrelayprovider": false,
            "__relay_internal__pv__PolarisShortDramaEnabledrelayprovider": true,
            "__relay_internal__pv__PolarisLinksInMediaEnabledrelayprovider": false,
            "__relay_internal__pv__PolarisProductTagIndicatorEnabledrelayprovider": true,
            "__relay_internal__pv__PolarisThreadsStyleCommentsEnabledrelayprovider": false,
        })
    );
    assert_eq!(
        bridge.prepare_scripts(),
        [None, Some(PREPARE_SCRIPT.to_owned())]
    );
}

#[tokio::test]
async fn asks_the_pages_query_when_the_page_came_without_its_answer() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond("/reels/", reels_page("1111", "7", false))
            .respond("/graphql/query", fixture("instagram/clips_tab.json")),
    ));
    let session = account_session(bridge.clone());
    let page = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    assert_eq!(page.items.len(), 2);
    let request = &bridge.http.requests()[1];
    assert_eq!(field(form_of(request), "doc_id"), "1111");
    assert_eq!(
        variables_of(request),
        json!({ "data": { "container_module": "clips_tab_desktop_page" }, "first": 2 })
    );
}

#[tokio::test]
async fn reads_the_page_again_when_its_query_fails() {
    let retired = r#"{"data":null,"errors":[{"message":"Query not found","severity":"CRITICAL"}]}"#;
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond("/reels/", reels_page("1111", "7", true))
            .respond("/graphql/query", retired)
            .respond("/reels/", reels_page("2222", "7", true))
            .respond("/graphql/query", fixture("instagram/clips_tab.json"))
            .respond("/graphql/query", fixture("instagram/clips_tab.json")),
    ));
    let session = account_session(bridge.clone());
    let instagram = Instagram::new();
    let first = instagram
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    // Instagram retires the query while the feed is open.
    let second = instagram
        .fetch_page(&session, &FeedSource::ForYou, first.next.as_ref())
        .await
        .unwrap();
    assert_eq!(second.items.len(), 2);
    instagram
        .fetch_page(&session, &FeedSource::ForYou, second.next.as_ref())
        .await
        .unwrap();

    let requests = bridge.http.requests();
    assert_eq!(field(form_of(&requests[1]), "doc_id"), "1111");
    assert_eq!(field(form_of(&requests[3]), "doc_id"), "2222");
    assert_eq!(variables_of(&requests[3])["after"], "NEXT-CURSOR");
    // The next page goes on with the query that worked, without reading
    // the page again.
    assert_eq!(field(form_of(&requests[4]), "doc_id"), "2222");
    assert_eq!(requests.len(), 5);
}

#[tokio::test]
async fn says_instagram_changed_when_the_query_keeps_failing() {
    let retired = r#"{"data":null,"errors":[{"message":"Query not found"}]}"#;
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond("/reels/", reels_page("1111", "7", true))
            .respond("/graphql/query", retired)
            .respond("/reels/", reels_page("1111", "7", true)),
    ));
    let session = account_session(bridge.clone());
    let instagram = Instagram::new();
    let first = instagram
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap();
    let error = instagram
        .fetch_page(&session, &FeedSource::ForYou, first.next.as_ref())
        .await
        .unwrap_err();
    assert!(
        matches!(&error, ProviderError::Parse { message } if message.contains("Query not found")),
        "{error:?}"
    );
    // Read again once, not in a loop.
    assert_eq!(bridge.http.requests().len(), 3);
}

#[tokio::test]
async fn says_instagram_changed_when_the_reels_page_names_no_query() {
    let bridge = Arc::new(StaticBridge::new(StaticHttp::default().respond(
        "/reels/",
        "<!DOCTYPE html><html><head><title>Instagram</title></head></html>",
    )));
    let session = account_session(bridge.clone());
    let error = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert!(
        matches!(&error, ProviderError::Parse { message } if message.contains("names no Reels query")),
        "{error:?}"
    );
    assert_eq!(bridge.http.requests().len(), 1);
}

#[tokio::test]
async fn a_reels_page_made_for_a_visitor_means_the_session_expired() {
    // What Instagram serves once an account's session is over: the page
    // anyone gets, with reels, but not the account's.
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default().respond("/reels/", reels_page("1111", "0", true)),
    ));
    let error = Instagram::new()
        .fetch_page(&account_session(bridge), &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert_eq!(error, ProviderError::SessionExpired);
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
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond("/reels/", reels_page("1111", "7", false))
            .respond(
                "/graphql/query",
                "<!DOCTYPE html><html>Login • Instagram</html>",
            ),
    ));
    let session = account_session(bridge);
    let error = Instagram::new()
        .fetch_page(&session, &FeedSource::ForYou, None)
        .await
        .unwrap_err();
    assert_eq!(error, ProviderError::SessionExpired);
}

#[tokio::test]
async fn login_required_status_means_the_session_expired() {
    let bridge = Arc::new(StaticBridge::new(
        StaticHttp::default()
            .respond("/reels/", reels_page("1111", "7", false))
            .respond_with(
                "/graphql/query",
                Ok(HttpResponse {
                    status: 401,
                    headers: vec![],
                    body: r#"{"message":"login_required","status":"fail"}"#.into(),
                }),
            ),
    ));
    let session = account_session(bridge);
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
