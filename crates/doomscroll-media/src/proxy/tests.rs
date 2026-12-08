use std::sync::Arc;
use std::time::Duration;

use doomscroll_core::provider::MediaPolicy;
use doomscroll_net::CookieJar;
use url::Url;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, Request as MockRequest, Respond, ResponseTemplate};

use super::*;

const BLOCK: u64 = 64;

/// A CDN that serves `data` with proper range support, or ignores `Range`
/// like some misconfigured servers do.
struct Cdn {
    data: Vec<u8>,
    content_type: &'static str,
    honour_ranges: bool,
    delay: Duration,
}

impl Cdn {
    fn new(data: Vec<u8>) -> Self {
        Self {
            data,
            content_type: "video/mp4",
            honour_ranges: true,
            delay: Duration::ZERO,
        }
    }
}

impl Respond for Cdn {
    fn respond(&self, request: &MockRequest) -> ResponseTemplate {
        let length = self.data.len() as u64;
        let range = request
            .headers
            .get("range")
            .and_then(|value| value.to_str().ok())
            .and_then(ByteRange::parse)
            .filter(|_| self.honour_ranges);
        let template = match range {
            None => ResponseTemplate::new(200).set_body_raw(self.data.clone(), self.content_type),
            Some(range) => match range.resolve(length) {
                Some((start, end)) => ResponseTemplate::new(206)
                    .insert_header("content-range", ContentRange::header(start, end, length))
                    .set_body_raw(
                        self.data[usize::try_from(start).unwrap()..=usize::try_from(end).unwrap()]
                            .to_vec(),
                        self.content_type,
                    ),
                None => ResponseTemplate::new(416)
                    .insert_header("content-range", format!("bytes */{length}")),
            },
        };
        template.set_delay(self.delay)
    }
}

fn bytes(length: usize) -> Vec<u8> {
    (0..length)
        .map(|i| u8::try_from(i * 31 % 251).unwrap())
        .collect()
}

fn policy(server: &MockServer) -> MediaPolicy {
    MediaPolicy {
        allowed_hosts: vec![
            Url::parse(&server.uri())
                .unwrap()
                .host_str()
                .unwrap()
                .into(),
        ],
        referer: Some("https://www.example.com/".into()),
        send_cookies: false,
    }
}

fn config(dir: &std::path::Path) -> ProxyConfig {
    ProxyConfig {
        block_size: BLOCK,
        max_response: 4 * BLOCK,
        max_full_response: 10_000,
        max_fetch: 8 * BLOCK,
        first_fetch: 2 * BLOCK,
        cache_capacity: 1024 * 1024,
        ..ProxyConfig::new(dir.to_owned())
    }
}

struct Harness {
    server: MockServer,
    proxy: MediaProxy,
    context: Arc<MediaContext>,
    _dir: tempfile::TempDir,
}

impl Harness {
    async fn new(cdn: Cdn) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let proxy = MediaProxy::open(config(dir.path())).await.unwrap();
        Self::with(cdn, proxy, dir).await
    }

    async fn with(cdn: Cdn, proxy: MediaProxy, dir: tempfile::TempDir) -> Self {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/video.mp4"))
            .respond_with(cdn)
            .mount(&server)
            .await;
        let context = Arc::new(MediaContext::insecure(policy(&server), None));
        Self {
            server,
            proxy,
            context,
            _dir: dir,
        }
    }

    fn register(&self, key: &str) -> String {
        self.proxy
            .register(
                &format!("{}/video.mp4?sig=1", self.server.uri()),
                MediaKind::Video,
                key,
                &self.context,
                Registration::Replace,
            )
            .unwrap()
    }

    async fn get(&self, token: &str, range: Option<&str>) -> Response<Vec<u8>> {
        let mut request = Request::builder().uri(format!("dsmedia://localhost/{token}"));
        if let Some(range) = range {
            request = request.header("range", range);
        }
        self.proxy.handle(&request.body(Vec::new()).unwrap()).await
    }

    async fn upstream_requests(&self) -> usize {
        self.server.received_requests().await.unwrap().len()
    }
}

fn header_of<'a>(response: &'a Response<Vec<u8>>, name: &str) -> &'a str {
    response.headers().get(name).unwrap().to_str().unwrap()
}

#[tokio::test]
async fn answers_ranges_and_serves_repeats_from_the_cache() {
    let data = bytes(1000);
    let harness = Harness::new(Cdn::new(data.clone())).await;
    let token = harness.register("item#v0");

    let response = harness.get(&token, Some("bytes=10-99")).await;
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(header_of(&response, "content-range"), "bytes 10-99/1000");
    assert_eq!(header_of(&response, "content-length"), "90");
    assert_eq!(header_of(&response, "accept-ranges"), "bytes");
    assert_eq!(header_of(&response, "content-type"), "video/mp4");
    assert_eq!(response.body(), &data[10..100]);
    let after_first = harness.upstream_requests().await;
    assert_eq!(after_first, 1);

    let again = harness.get(&token, Some("bytes=10-99")).await;
    assert_eq!(again.body(), &data[10..100]);
    assert_eq!(harness.upstream_requests().await, after_first);
}

#[tokio::test]
async fn sends_the_policy_referer_to_the_cdn() {
    let harness = Harness::new(Cdn::new(bytes(100))).await;
    let token = harness.register("item#v0");
    harness.get(&token, Some("bytes=0-")).await;
    let requests = harness.server.received_requests().await.unwrap();
    assert_eq!(
        requests[0].headers.get("referer").unwrap(),
        "https://www.example.com/"
    );
    assert_eq!(
        requests[0].headers.get("accept-encoding").unwrap(),
        "identity"
    );
}

#[tokio::test]
async fn limits_open_ranges_to_the_response_window() {
    let data = bytes(1000);
    let harness = Harness::new(Cdn::new(data.clone())).await;
    let token = harness.register("item#v0");

    let response = harness.get(&token, Some("bytes=0-")).await;
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(header_of(&response, "content-range"), "bytes 0-255/1000");
    assert_eq!(response.body(), &data[..256]);

    let tail = harness.get(&token, Some("bytes=900-")).await;
    assert_eq!(header_of(&tail, "content-range"), "bytes 900-999/1000");
    assert_eq!(tail.body(), &data[900..]);

    let suffix = harness.get(&token, Some("bytes=-50")).await;
    assert_eq!(header_of(&suffix, "content-range"), "bytes 950-999/1000");
    assert_eq!(suffix.body(), &data[950..]);
}

#[tokio::test]
async fn answers_requests_without_range_in_full() {
    let data = bytes(1000);
    let harness = Harness::new(Cdn::new(data.clone())).await;
    let token = harness.register("item#v0");
    let response = harness.get(&token, None).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(header_of(&response, "content-length"), "1000");
    assert_eq!(response.body(), &data);
}

#[tokio::test]
async fn ignores_malformed_range_headers() {
    let data = bytes(300);
    let harness = Harness::new(Cdn::new(data.clone())).await;
    let token = harness.register("item#v0");
    let response = harness.get(&token, Some("bytes=oops")).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.body(), &data);
}

#[tokio::test]
async fn rejects_unsatisfiable_ranges() {
    let harness = Harness::new(Cdn::new(bytes(1000))).await;
    let token = harness.register("item#v0");
    let response = harness.get(&token, Some("bytes=5000-")).await;
    assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(header_of(&response, "content-range"), "bytes */1000");
    // The length is known now; valid ranges still work.
    let response = harness.get(&token, Some("bytes=0-9")).await;
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
}

#[tokio::test]
async fn copes_with_cdns_that_ignore_range() {
    let data = bytes(1000);
    let harness = Harness::new(Cdn {
        honour_ranges: false,
        ..Cdn::new(data.clone())
    })
    .await;
    let token = harness.register("item#v0");

    let response = harness.get(&token, Some("bytes=500-599")).await;
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(header_of(&response, "content-range"), "bytes 500-599/1000");
    assert_eq!(response.body(), &data[500..600]);

    // The whole body was cached on the first request.
    let other = harness.get(&token, Some("bytes=0-99")).await;
    assert_eq!(other.body(), &data[..100]);
    assert_eq!(harness.upstream_requests().await, 1);
}

#[tokio::test]
async fn refuses_resources_too_large_for_a_full_answer() {
    let harness = Harness::new(Cdn::new(bytes(20_000))).await;
    let token = harness.register("item#v0");
    let response = harness.get(&token, None).await;
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    // Ranges still work.
    let response = harness.get(&token, Some("bytes=19000-19099")).await;
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
}

#[tokio::test]
async fn fetches_each_block_once_under_concurrent_requests() {
    let data = bytes(1000);
    let harness = Arc::new(
        Harness::new(Cdn {
            delay: Duration::from_millis(100),
            ..Cdn::new(data.clone())
        })
        .await,
    );
    let token = harness.register("item#v0");
    let requests: Vec<_> = (0..8)
        .map(|_| {
            let harness = Arc::clone(&harness);
            let token = token.clone();
            tokio::spawn(async move { harness.get(&token, Some("bytes=0-99")).await })
        })
        .collect();
    for request in requests {
        let response = request.await.unwrap();
        assert_eq!(response.body(), &data[..100]);
    }
    assert_eq!(harness.upstream_requests().await, 1);
}

#[tokio::test]
async fn prefetches_the_start_of_a_resource() {
    let data = bytes(1000);
    let harness = Harness::new(Cdn::new(data.clone())).await;
    let token = harness.register("item#v0");
    harness.proxy.prefetch(&token, 300).await.unwrap();
    let after_prefetch = harness.upstream_requests().await;
    assert_eq!(harness.proxy.cache_size(), 320, "five blocks of 64 bytes");

    let response = harness.get(&token, Some("bytes=0-299")).await;
    assert_eq!(response.body(), &data[..256]);
    assert_eq!(harness.upstream_requests().await, after_prefetch);

    // Prefetching again downloads nothing.
    harness.proxy.prefetch(&token, 300).await.unwrap();
    assert_eq!(harness.upstream_requests().await, after_prefetch);
}

#[tokio::test]
async fn keeps_the_cache_across_restarts_and_new_links() {
    let data = bytes(1000);
    let dir = tempfile::tempdir().unwrap();
    {
        let proxy = MediaProxy::open(config(dir.path())).await.unwrap();
        let harness =
            Harness::with(Cdn::new(data.clone()), proxy, tempfile::tempdir().unwrap()).await;
        let token = harness.register("item#v0");
        harness.get(&token, Some("bytes=0-199")).await;
    }
    let proxy = MediaProxy::open(config(dir.path())).await.unwrap();
    let harness = Harness::with(Cdn::new(data.clone()), proxy, dir).await;
    let token = harness.register("item#v0");
    let response = harness.get(&token, Some("bytes=0-199")).await;
    assert_eq!(response.body(), &data[..200]);
    assert_eq!(harness.upstream_requests().await, 0);
}

#[tokio::test]
async fn reports_expired_links_and_rate_limits() {
    let server = MockServer::start().await;
    Mock::given(path("/expired.mp4"))
        .respond_with(ResponseTemplate::new(403))
        .mount(&server)
        .await;
    Mock::given(path("/busy.mp4"))
        .respond_with(ResponseTemplate::new(429))
        .mount(&server)
        .await;
    Mock::given(path("/broken.mp4"))
        .respond_with(ResponseTemplate::new(500))
        .mount(&server)
        .await;
    let dir = tempfile::tempdir().unwrap();
    let proxy = MediaProxy::open(config(dir.path())).await.unwrap();
    let context = Arc::new(MediaContext::insecure(policy(&server), None));

    for (file, status) in [
        ("expired", StatusCode::GONE),
        ("busy", StatusCode::TOO_MANY_REQUESTS),
        ("broken", StatusCode::BAD_GATEWAY),
    ] {
        let token = proxy
            .register(
                &format!("{}/{file}.mp4", server.uri()),
                MediaKind::Video,
                file,
                &context,
                Registration::Replace,
            )
            .unwrap();
        let request = Request::builder()
            .uri(format!("dsmedia://localhost/{token}"))
            .header("range", "bytes=0-")
            .body(Vec::new())
            .unwrap();
        let response = proxy.handle(&request).await;
        assert_eq!(response.status(), status, "{file}");
        assert_eq!(
            header_of(&response, "content-type"),
            "text/plain; charset=utf-8"
        );
    }
}

#[tokio::test]
async fn detects_resources_that_changed_behind_a_key() {
    let harness = Harness::new(Cdn::new(bytes(1000))).await;
    let token = harness.register("item#v0");
    harness.get(&token, Some("bytes=0-99")).await;

    harness.server.reset().await;
    let replaced = bytes(1200);
    Mock::given(path("/video.mp4"))
        .respond_with(Cdn::new(replaced.clone()))
        .mount(&harness.server)
        .await;

    let response = harness.get(&token, Some("bytes=600-699")).await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    // The player reloads and gets the new resource, not stale blocks.
    let response = harness.get(&token, Some("bytes=0-99")).await;
    assert_eq!(header_of(&response, "content-range"), "bytes 0-99/1200");
    assert_eq!(response.body(), &replaced[..100]);
}

#[tokio::test]
async fn does_not_follow_redirects_to_other_hosts() {
    let server = MockServer::start().await;
    let elsewhere = server.uri().replace("127.0.0.1", "localhost");
    Mock::given(path("/video.mp4"))
        .respond_with(
            ResponseTemplate::new(302).insert_header("location", format!("{elsewhere}/secret")),
        )
        .mount(&server)
        .await;
    let dir = tempfile::tempdir().unwrap();
    let proxy = MediaProxy::open(config(dir.path())).await.unwrap();
    let context = Arc::new(MediaContext::insecure(policy(&server), None));
    let token = proxy
        .register(
            &format!("{}/video.mp4", server.uri()),
            MediaKind::Video,
            "k",
            &context,
            Registration::Replace,
        )
        .unwrap();
    let request = Request::builder()
        .uri(format!("dsmedia://localhost/{token}"))
        .body(Vec::new())
        .unwrap();
    assert_eq!(
        proxy.handle(&request).await.status(),
        StatusCode::BAD_GATEWAY
    );
    let requests = server.received_requests().await.unwrap();
    assert!(
        requests
            .iter()
            .all(|request| request.url.path() == "/video.mp4")
    );
}

#[tokio::test]
async fn sends_cookies_only_when_the_policy_asks() {
    for send_cookies in [false, true] {
        let server = MockServer::start().await;
        Mock::given(path("/video.mp4"))
            .respond_with(Cdn::new(bytes(10)))
            .mount(&server)
            .await;
        let jar = CookieJar::new();
        jar.add_set_cookie("session=secret", &Url::parse(&server.uri()).unwrap());
        let context = Arc::new(MediaContext::insecure(
            MediaPolicy {
                send_cookies,
                ..policy(&server)
            },
            Some(&jar),
        ));
        let dir = tempfile::tempdir().unwrap();
        let proxy = MediaProxy::open(config(dir.path())).await.unwrap();
        let token = proxy
            .register(
                &format!("{}/video.mp4", server.uri()),
                MediaKind::Video,
                "k",
                &context,
                Registration::Replace,
            )
            .unwrap();
        let request = Request::builder()
            .uri(format!("dsmedia://localhost/{token}"))
            .body(Vec::new())
            .unwrap();
        assert_eq!(proxy.handle(&request).await.status(), StatusCode::OK);
        let requests = server.received_requests().await.unwrap();
        assert_eq!(
            requests[0].headers.get("cookie").is_some(),
            send_cookies,
            "send_cookies = {send_cookies}"
        );
    }
}

#[tokio::test]
async fn answers_head_without_a_body_and_refuses_other_methods() {
    let harness = Harness::new(Cdn::new(bytes(1000))).await;
    let token = harness.register("item#v0");

    let head = Request::builder()
        .method("HEAD")
        .uri(format!("dsmedia://localhost/{token}"))
        .header("range", "bytes=0-")
        .body(Vec::new())
        .unwrap();
    let response = harness.proxy.handle(&head).await;
    assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(header_of(&response, "content-range"), "bytes 0-255/1000");
    assert!(response.body().is_empty());

    let post = Request::builder()
        .method("POST")
        .uri(format!("dsmedia://localhost/{token}"))
        .body(Vec::new())
        .unwrap();
    let response = harness.proxy.handle(&post).await;
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(header_of(&response, "allow"), "GET, HEAD");
}

#[tokio::test]
async fn refuses_unknown_tokens_and_sets_protective_headers() {
    let harness = Harness::new(Cdn::new(bytes(10))).await;
    let response = harness.get("nope", None).await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(header_of(&response, "x-content-type-options"), "nosniff");
    assert_eq!(
        header_of(&response, "content-security-policy"),
        "default-src 'none'; sandbox"
    );
    assert_eq!(header_of(&response, "cache-control"), "no-store");
    assert_eq!(harness.upstream_requests().await, 0);
}

#[tokio::test]
async fn never_serves_non_media_content_types() {
    let harness = Harness::new(Cdn {
        content_type: "text/html",
        ..Cdn::new(bytes(10))
    })
    .await;
    let token = harness.register("item#v0");
    let response = harness.get(&token, None).await;
    assert_eq!(header_of(&response, "content-type"), "video/mp4");
}

#[test]
fn sanitizes_content_types() {
    let cases = [
        (
            MediaKind::Video,
            Some("video/webm; codecs=vp9"),
            "video/webm",
        ),
        (MediaKind::Video, Some("VIDEO/MP4"), "video/mp4"),
        (
            MediaKind::Video,
            Some("application/octet-stream"),
            "video/mp4",
        ),
        (MediaKind::Video, Some("image/png"), "video/mp4"),
        (MediaKind::Video, None, "video/mp4"),
        (MediaKind::Image, Some("image/webp"), "image/webp"),
        (MediaKind::Image, Some("image/svg+xml"), "image/jpeg"),
        (MediaKind::Image, Some("image/x\"y"), "image/jpeg"),
        (MediaKind::Audio, Some("audio/mpeg"), "audio/mpeg"),
        (MediaKind::Audio, Some("text/html"), "audio/mp4"),
    ];
    for (kind, reported, expected) in cases {
        assert_eq!(content_type(kind, reported), expected, "{reported:?}");
    }
}

#[test]
fn appends_only_the_requested_part_of_a_block() {
    let mut body = Vec::new();
    append_overlap(&mut body, 64, &[1; 64], 70, 80);
    assert_eq!(body.len(), 11);
    body.clear();
    append_overlap(&mut body, 0, &[1; 64], 10, 1000);
    assert_eq!(body.len(), 54);
    body.clear();
    append_overlap(&mut body, 128, &[1; 64], 0, 50);
    assert!(body.is_empty());
}
