//! Network abstractions used by providers.
//!
//! Providers never talk to the network directly. They describe requests and
//! send them through a [`Session`], which offers two transports:
//!
//! * [`HttpClient`]: a plain HTTP client with the account's cookie jar.
//! * [`PageBridge`]: runs `fetch()` *inside* a hidden, never-shown webview
//!   loaded on the provider's origin. The provider's own scripts attach
//!   whatever request signatures they require, so we do not have to
//!   re-implement them. Only JSON comes back; the page is never displayed.
//!
//! Keeping these as traits lets the provider code stay platform independent
//! and fully testable with canned responses.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::error::ProviderError;
use crate::ids::AccountId;

/// HTTP method.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Method {
    Get,
    Post,
}

impl Method {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
        }
    }
}

/// Request body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum Body {
    Json(serde_json::Value),
    Form(Vec<(String, String)>),
}

/// A provider API request.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HttpRequest {
    pub method: Method,
    pub url: Url,
    pub headers: Vec<(String, String)>,
    pub body: Option<Body>,
}

impl HttpRequest {
    pub fn get(url: Url) -> Self {
        Self {
            method: Method::Get,
            url,
            headers: Vec::new(),
            body: None,
        }
    }

    pub fn post_json(url: Url, body: serde_json::Value) -> Self {
        Self {
            method: Method::Post,
            url,
            headers: vec![("content-type".into(), "application/json".into())],
            body: Some(Body::Json(body)),
        }
    }

    pub fn post_form(url: Url, form: Vec<(String, String)>) -> Self {
        Self {
            method: Method::Post,
            url,
            headers: vec![(
                "content-type".into(),
                "application/x-www-form-urlencoded".into(),
            )],
            body: Some(Body::Form(form)),
        }
    }

    #[must_use]
    pub fn header(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.headers.push((name.into(), value.into()));
        self
    }
}

/// A provider API response. Bodies are always text (JSON).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl HttpResponse {
    pub fn ok(body: impl Into<String>) -> Self {
        Self {
            status: 200,
            headers: Vec::new(),
            body: body.into(),
        }
    }

    pub const fn is_success(&self) -> bool {
        self.status >= 200 && self.status < 300
    }

    /// Case-insensitive header lookup.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    /// Fails with a classified [`ProviderError`] for non-2xx responses.
    pub fn error_for_status(self) -> Result<Self, ProviderError> {
        if self.is_success() {
            return Ok(self);
        }
        Err(match ProviderError::from_status(self.status) {
            ProviderError::RateLimited { .. } => ProviderError::RateLimited {
                retry_after_secs: self.header("retry-after").and_then(|v| v.parse().ok()),
            },
            other => other,
        })
    }

    /// Deserializes the body as JSON.
    pub fn json<T: DeserializeOwned>(&self) -> Result<T, ProviderError> {
        serde_json::from_str(&self.body).map_err(|e| {
            let preview: String = self.body.chars().take(120).collect();
            ProviderError::parse(format!("{e} (body starts with {preview:?})"))
        })
    }
}

/// Plain HTTP transport bound to one account's cookie jar.
#[async_trait]
pub trait HttpClient: Send + Sync + fmt::Debug {
    async fn execute(&self, request: HttpRequest) -> Result<HttpResponse, ProviderError>;

    /// Reads a cookie value for `url`, e.g. a CSRF token.
    fn cookie(&self, url: &Url, name: &str) -> Option<String>;
}

/// A request executed inside the provider's page context.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BridgeRequest {
    pub request: HttpRequest,
    /// Optional JavaScript source of a single (possibly async) function that
    /// receives `req` (`{ url, method, headers, body }`) and returns the
    /// request to send, for example with a signature computed by the
    /// provider's own scripts. The bridge evaluates it as `(source)(req)`,
    /// so a function declaration or expression both work; leading comments
    /// are allowed, a trailing semicolon is not.
    pub prepare: Option<String>,
    /// How the page sends the request.
    #[serde(default)]
    pub transport: BridgeTransport,
}

/// How a [`BridgeRequest`] is sent from inside the page.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BridgeTransport {
    /// The page's `fetch`.
    #[default]
    Fetch,
    /// An `XMLHttpRequest`: some sites' security scripts only sign those,
    /// because the sites' own HTTP clients use them.
    Xhr,
}

/// In-page transport (see module docs).
#[async_trait]
pub trait PageBridge: Send + Sync + fmt::Debug {
    async fn fetch(&self, request: BridgeRequest) -> Result<HttpResponse, ProviderError>;

    /// Calls `function`, the JavaScript source of one function without
    /// arguments (possibly async), in the page and returns its JSON result.
    /// Providers use it to look at the page itself, for example to tell
    /// whether it is showing a verification check. Comments are allowed
    /// around the source; a trailing semicolon is not.
    async fn evaluate(&self, function: &str) -> Result<serde_json::Value, ProviderError>;
}

/// Who a session acts as.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionIdentity {
    /// Logged out. Guest sessions are ephemeral and never persisted.
    Guest,
    /// A signed-in account.
    Account(AccountId),
}

/// Language and region preferences sent to providers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Locale {
    /// BCP-47 language, e.g. `en`.
    pub language: String,
    /// ISO 3166 region, e.g. `US`.
    pub region: String,
}

impl Default for Locale {
    fn default() -> Self {
        Self {
            language: "en".into(),
            region: "US".into(),
        }
    }
}

/// Everything a provider needs to make requests on behalf of one identity.
#[derive(Debug, Clone)]
pub struct Session {
    pub identity: SessionIdentity,
    pub http: Arc<dyn HttpClient>,
    pub bridge: Option<Arc<dyn PageBridge>>,
    pub locale: Locale,
}

impl Session {
    pub const fn is_guest(&self) -> bool {
        matches!(self.identity, SessionIdentity::Guest)
    }

    /// The in-page bridge, or an error if this platform/session has none.
    pub fn bridge(&self) -> Result<&Arc<dyn PageBridge>, ProviderError> {
        self.bridge
            .as_ref()
            .ok_or_else(|| ProviderError::bridge("no provider session is available"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_rate_limit_with_retry_after() {
        let response = HttpResponse {
            status: 429,
            headers: vec![("Retry-After".into(), "12".into())],
            body: String::new(),
        };
        assert_eq!(
            response.error_for_status().unwrap_err(),
            ProviderError::RateLimited {
                retry_after_secs: Some(12)
            }
        );
    }

    #[test]
    fn json_errors_include_body_preview() {
        let err = HttpResponse::ok("<html>blocked</html>")
            .json::<serde_json::Value>()
            .unwrap_err();
        assert!(matches!(err, ProviderError::Parse { message } if message.contains("<html>")));
    }
}
