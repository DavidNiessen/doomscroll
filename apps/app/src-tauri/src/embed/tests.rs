use std::collections::HashMap;

use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;

/// The page and one asset, as a fixed map from path to file.
struct Files(HashMap<&'static str, Resource>);

impl Files {
    fn page() -> Arc<Self> {
        Arc::new(Self(HashMap::from([
            (
                "/embed/",
                Resource {
                    body: b"<!doctype html><title>player</title>".to_vec(),
                    content_type: "text/html".into(),
                },
            ),
            (
                "/embed/assets/page.js",
                Resource {
                    body: b"start();".to_vec(),
                    content_type: "text/javascript".into(),
                },
            ),
        ])))
    }
}

#[async_trait]
impl PageSource for Files {
    async fn get(&self, uri: &Uri) -> Option<Resource> {
        self.0.get(uri.path()).cloned()
    }
}

const HOST_HERE: &str = "127.0.0.1:4321";

fn addressed(host: &str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(HOST, HeaderValue::from_str(host).unwrap());
    headers
}

async fn ask(method: Method, uri: &str, host: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    let files = Files::page();
    let response = answer(
        files.as_ref(),
        HOST_HERE,
        &method,
        &uri.parse().unwrap(),
        &addressed(host),
    )
    .await;
    let (parts, body) = response.into_parts();
    let body = body.collect().await.unwrap().to_bytes().to_vec();
    (parts.status, parts.headers, body)
}

#[test]
fn maps_the_page_and_its_assets_and_nothing_else() {
    assert_eq!(asset_path("/embed/").as_deref(), Some("/embed/index.html"));
    assert_eq!(
        asset_path("/embed/assets/index-4I9t.js").as_deref(),
        Some("/embed/assets/index-4I9t.js")
    );
    assert_eq!(
        asset_path("/embed/assets/").as_deref(),
        Some("/embed/assets/index.html")
    );
    assert_eq!(asset_path("/"), None);
    assert_eq!(asset_path("/index.html"), None);
    assert_eq!(asset_path("/embed"), None);
    assert_eq!(asset_path("/assets/app.js"), None);
    assert_eq!(asset_path("/embed/../index.html"), None);
    assert_eq!(asset_path("/embed/./index.html"), None);
    assert_eq!(asset_path("/embed/..\\index.html"), None);
}

#[tokio::test]
async fn serves_the_page_with_its_headers() {
    let (status, headers, body) =
        ask(Method::GET, "/embed/?v=dQw4w9WgXcQ&muted=1", HOST_HERE).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"<!doctype html><title>player</title>");
    assert_eq!(headers[CONTENT_TYPE], "text/html");
    assert_eq!(headers[CONTENT_LENGTH], "36");
    assert_eq!(headers[REFERRER_POLICY], "strict-origin-when-cross-origin");
    assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[CACHE_CONTROL], "no-cache");
    assert_eq!(headers[CONTENT_SECURITY_POLICY], CONTENT_SECURITY);
}

#[tokio::test]
async fn answers_head_without_a_body() {
    let (status, headers, body) = ask(Method::HEAD, "/embed/assets/page.js", HOST_HERE).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[CONTENT_LENGTH], "8");
    assert!(body.is_empty());
}

#[tokio::test]
async fn answers_only_requests_addressed_to_it() {
    for host in ["localhost:4321", "evil.example", "127.0.0.1:1234", ""] {
        let (status, _, body) = ask(Method::GET, "/embed/", host).await;
        assert_eq!(status, StatusCode::MISDIRECTED_REQUEST, "for {host:?}");
        assert!(body.is_empty());
    }
}

#[tokio::test]
async fn refuses_anything_but_reading() {
    for method in [Method::POST, Method::PUT, Method::DELETE, Method::OPTIONS] {
        let (status, headers, _) = ask(method.clone(), "/embed/", HOST_HERE).await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "for {method}");
        assert_eq!(headers[ALLOW], "GET, HEAD");
    }
}

#[tokio::test]
async fn has_nothing_else() {
    let (status, _, body) = ask(Method::GET, "/embed/missing.js", HOST_HERE).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body.is_empty());
}

/// Sends a GET for `url` with `host` as its `Host`.
async fn get(url: &Url, host: &str) -> (StatusCode, Vec<u8>) {
    let client: HttpClient = Client::builder(TokioExecutor::new()).build_http();
    let request = Request::get(url.as_str())
        .header(HOST, host)
        .body(Empty::new())
        .unwrap();
    let response = client.request(request).await.unwrap();
    let status = response.status();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, body.to_vec())
}

#[tokio::test]
async fn serves_on_a_port_of_127_0_0_1() {
    let server = EmbedServer::start(Files::page()).unwrap();
    let url = server.page_url();
    assert_eq!(url.scheme(), "http");
    assert_eq!(url.host_str(), Some("127.0.0.1"));
    assert_eq!(url.path(), PAGE_PATH);
    assert!(server.address().ip().is_loopback());

    let own = server.address().to_string();
    let (status, body) = get(&url, &own).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"<!doctype html><title>player</title>");

    // The same server, reached through a name that points at it.
    let (status, _) = get(&url, "rebound.example").await;
    assert_eq!(status, StatusCode::MISDIRECTED_REQUEST);
}

#[tokio::test]
async fn passes_requests_on_to_the_dev_server() {
    let vite = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/src/embed/main.ts"))
        .and(query_param("import", ""))
        .respond_with(ResponseTemplate::new(200).set_body_raw("export {};", "text/javascript"))
        .mount(&vite)
        .await;
    let dev = DevServer::new(Url::parse(&vite.uri()).unwrap());

    let found = dev.get(&"/src/embed/main.ts?import".parse().unwrap()).await;
    assert_eq!(
        found,
        Some(Resource {
            body: b"export {};".to_vec(),
            content_type: "text/javascript".into(),
        })
    );
    assert_eq!(dev.get(&"/missing".parse().unwrap()).await, None);
}
