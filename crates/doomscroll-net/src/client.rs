//! A cookie-aware [`HttpClient`] implementation backed by `reqwest`.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use doomscroll_core::ProviderError;
use doomscroll_core::transport::{Body, HttpClient, HttpRequest, HttpResponse, Method};
use reqwest::cookie::{CookieStore, Jar};
use url::Url;

/// A cookie jar shared by every client acting as the same identity.
#[derive(Clone, Default)]
pub struct CookieJar(Arc<Jar>);

impl fmt::Debug for CookieJar {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Never print cookie values: they are credentials.
        f.write_str("CookieJar(..)")
    }
}

impl CookieJar {
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds a cookie given in `Set-Cookie` syntax, scoped to `url`.
    pub fn add_set_cookie(&self, set_cookie: &str, url: &Url) {
        self.0.add_cookie_str(set_cookie, url);
    }

    /// Adds a simple `name=value` cookie for `domain` (e.g. `.tiktok.com`).
    pub fn add(&self, name: &str, value: &str, domain: &str, url: &Url) {
        let domain = domain.trim_start_matches('.');
        self.0.add_cookie_str(
            &format!("{name}={value}; Domain={domain}; Path=/; Secure"),
            url,
        );
    }

    /// The `Cookie` header value the jar would send to `url`.
    pub fn header_for(&self, url: &Url) -> Option<String> {
        self.0
            .cookies(url)
            .and_then(|value| value.to_str().ok().map(str::to_owned))
    }

    /// Reads one cookie value for `url`.
    pub fn get(&self, url: &Url, name: &str) -> Option<String> {
        self.header_for(url).and_then(|header| {
            parse_cookie_header(&header)
                .into_iter()
                .find(|(n, _)| n == name)
                .map(|(_, v)| v)
        })
    }

    /// The jar as a `reqwest` cookie store, for clients built elsewhere
    /// (such as the media proxy's) that must share this identity.
    pub fn cookie_store(&self) -> Arc<Jar> {
        Arc::clone(&self.0)
    }
}

/// Splits a `Cookie` header into name/value pairs.
pub fn parse_cookie_header(header: &str) -> Vec<(String, String)> {
    header
        .split(';')
        .filter_map(|pair| {
            let (name, value) = pair.trim().split_once('=')?;
            (!name.is_empty()).then(|| (name.to_owned(), value.to_owned()))
        })
        .collect()
}

/// Joins name/value pairs into a `Cookie` header value.
pub fn cookie_header_value<'a>(cookies: impl IntoIterator<Item = (&'a str, &'a str)>) -> String {
    cookies
        .into_iter()
        .map(|(name, value)| format!("{name}={value}"))
        .collect::<Vec<_>>()
        .join("; ")
}

/// Plain HTTP transport for providers.
#[derive(Debug, Clone)]
pub struct NetHttpClient {
    client: reqwest::Client,
    jar: CookieJar,
}

impl NetHttpClient {
    /// Creates a client that reads and writes `jar`.
    pub fn new(jar: CookieJar) -> Result<Self, reqwest::Error> {
        let client = crate::client_builder()
            .cookie_provider(jar.cookie_store())
            .build()?;
        Ok(Self { client, jar })
    }

    pub const fn jar(&self) -> &CookieJar {
        &self.jar
    }
}

fn network_error(error: &reqwest::Error) -> ProviderError {
    if error.is_timeout() {
        ProviderError::network("the request timed out")
    } else if error.is_connect() {
        ProviderError::network("could not connect; check your internet connection")
    } else {
        // `without_url` keeps tokens in query strings out of logs and the UI.
        ProviderError::network(error.to_string())
    }
}

#[async_trait]
impl HttpClient for NetHttpClient {
    async fn execute(&self, request: HttpRequest) -> Result<HttpResponse, ProviderError> {
        let method = match request.method {
            Method::Get => reqwest::Method::GET,
            Method::Post => reqwest::Method::POST,
        };
        let mut builder = self.client.request(method, request.url);
        for (name, value) in &request.headers {
            builder = builder.header(name, value);
        }
        builder = match request.body {
            Some(Body::Json(json)) => builder.body(json.to_string()),
            Some(Body::Form(form)) => builder.body(
                url::form_urlencoded::Serializer::new(String::new())
                    .extend_pairs(form)
                    .finish(),
            ),
            None => builder,
        };

        let response = builder
            .send()
            .await
            .map_err(|e| network_error(&e.without_url()))?;
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .filter_map(|(name, value)| {
                value
                    .to_str()
                    .ok()
                    .map(|v| (name.as_str().to_owned(), v.to_owned()))
            })
            .collect();
        let body = response
            .text()
            .await
            .map_err(|e| network_error(&e.without_url()))?;
        Ok(HttpResponse {
            status,
            headers,
            body,
        })
    }

    fn cookie(&self, url: &Url, name: &str) -> Option<String> {
        self.jar.get(url, name)
    }
}

#[cfg(test)]
mod tests {
    use wiremock::matchers::{body_string, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    #[test]
    fn parses_and_formats_cookie_headers() {
        let pairs = parse_cookie_header("a=1; b=two=2;  ;c=");
        assert_eq!(
            pairs,
            [
                ("a".to_owned(), "1".to_owned()),
                ("b".to_owned(), "two=2".to_owned()),
                ("c".to_owned(), String::new())
            ]
        );
        assert_eq!(cookie_header_value([("a", "1"), ("b", "2")]), "a=1; b=2");
    }

    #[test]
    fn jar_scopes_cookies_to_domains() {
        let jar = CookieJar::new();
        let url = Url::parse("https://www.example.com/").unwrap();
        jar.add("sid", "secret", ".example.com", &url);
        let cdn = Url::parse("https://cdn.example.com/video.mp4").unwrap();
        assert_eq!(jar.get(&cdn, "sid").as_deref(), Some("secret"));
        let other = Url::parse("https://example.org/").unwrap();
        assert_eq!(jar.get(&other, "sid"), None);
        assert_eq!(format!("{jar:?}"), "CookieJar(..)");
    }

    #[tokio::test]
    async fn sends_requests_with_cookies_and_bodies() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/api"))
            .and(header("cookie", "sid=abc"))
            .and(header("x-test", "1"))
            .and(body_string("a=1&b=x+y"))
            .respond_with(
                ResponseTemplate::new(200)
                    .insert_header("set-cookie", "next=2; Path=/")
                    .set_body_string("{\"ok\":true}"),
            )
            .mount(&server)
            .await;

        let jar = CookieJar::new();
        let base = Url::parse(&server.uri()).unwrap();
        jar.add_set_cookie("sid=abc; Path=/", &base);
        let client = NetHttpClient::new(jar.clone()).unwrap();

        let request = HttpRequest::post_form(
            base.join("/api").unwrap(),
            vec![("a".into(), "1".into()), ("b".into(), "x y".into())],
        )
        .header("x-test", "1");
        let response = client.execute(request).await.unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.body, "{\"ok\":true}");
        // cookies set by the response land in the shared jar
        assert_eq!(client.cookie(&base, "next").as_deref(), Some("2"));
    }

    #[tokio::test]
    async fn reports_connection_failures_as_network_errors() {
        let client = NetHttpClient::new(CookieJar::new()).unwrap();
        let error = client
            .execute(HttpRequest::get(Url::parse("http://127.0.0.1:9/").unwrap()))
            .await
            .unwrap_err();
        assert!(matches!(error, ProviderError::Network { .. }));
    }
}
