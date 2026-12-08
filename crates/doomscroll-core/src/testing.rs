//! Test doubles for providers and transports.
//!
//! Enabled for this crate's tests and, through the `testing` feature, for
//! the tests of dependent crates (e.g. provider fixture tests).

use std::collections::VecDeque;
use std::sync::Arc;

use async_trait::async_trait;
use parking_lot::Mutex;
use url::Url;

use crate::error::ProviderError;
use crate::transport::{
    BridgeRequest, BridgeTransport, HttpClient, HttpRequest, HttpResponse, Locale, PageBridge,
    Session, SessionIdentity,
};

pub use crate::model::fixtures::video_item;

type Route = (String, Result<HttpResponse, ProviderError>);

/// Answers requests whose URL contains a registered substring, in order.
///
/// Each route is consumed once; requests are recorded for assertions.
#[derive(Debug, Default)]
pub struct StaticHttp {
    routes: Mutex<VecDeque<Route>>,
    cookies: Mutex<Vec<(String, String)>>,
    requests: Mutex<Vec<HttpRequest>>,
}

impl StaticHttp {
    /// Registers a JSON/text response for the next request matching `url_part`.
    #[must_use]
    pub fn respond(self, url_part: &str, body: impl Into<String>) -> Self {
        self.routes
            .lock()
            .push_back((url_part.to_owned(), Ok(HttpResponse::ok(body))));
        self
    }

    /// Registers a full response (or error) for `url_part`.
    #[must_use]
    pub fn respond_with(
        self,
        url_part: &str,
        response: Result<HttpResponse, ProviderError>,
    ) -> Self {
        self.routes
            .lock()
            .push_back((url_part.to_owned(), response));
        self
    }

    #[must_use]
    pub fn with_cookie(self, name: &str, value: &str) -> Self {
        self.cookies.lock().push((name.into(), value.into()));
        self
    }

    /// All requests seen so far.
    pub fn requests(&self) -> Vec<HttpRequest> {
        self.requests.lock().clone()
    }

    fn answer(&self, request: HttpRequest) -> Result<HttpResponse, ProviderError> {
        let url = request.url.to_string();
        self.requests.lock().push(request);
        let mut routes = self.routes.lock();
        let index = routes
            .iter()
            .position(|(part, _)| url.contains(part.as_str()))
            .ok_or_else(|| ProviderError::network(format!("no canned response for {url}")))?;
        routes.remove(index).expect("index is valid").1
    }
}

#[async_trait]
impl HttpClient for StaticHttp {
    async fn execute(&self, request: HttpRequest) -> Result<HttpResponse, ProviderError> {
        self.answer(request)
    }

    fn cookie(&self, _url: &Url, name: &str) -> Option<String> {
        self.cookies
            .lock()
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.clone())
    }
}

/// A [`PageBridge`] backed by a [`StaticHttp`] route table.
#[derive(Debug, Default)]
pub struct StaticBridge {
    pub http: StaticHttp,
    prepared: Mutex<Vec<Option<String>>>,
    transports: Mutex<Vec<BridgeTransport>>,
    /// What [`PageBridge::evaluate`] answers, in order; then `null`.
    evaluations: Mutex<VecDeque<Result<serde_json::Value, ProviderError>>>,
    evaluated: Mutex<Vec<String>>,
}

impl StaticBridge {
    pub fn new(http: StaticHttp) -> Self {
        Self {
            http,
            ..Self::default()
        }
    }

    /// Registers the answer of the next [`PageBridge::evaluate`] call.
    #[must_use]
    pub fn evaluates_to(self, result: Result<serde_json::Value, ProviderError>) -> Self {
        self.evaluations.lock().push_back(result);
        self
    }

    /// The functions passed to [`PageBridge::evaluate`] so far.
    pub fn evaluated(&self) -> Vec<String> {
        self.evaluated.lock().clone()
    }

    /// How each request was to be sent.
    pub fn transports(&self) -> Vec<BridgeTransport> {
        self.transports.lock().clone()
    }

    /// The `prepare` scripts passed with each request.
    pub fn prepare_scripts(&self) -> Vec<Option<String>> {
        self.prepared.lock().clone()
    }
}

#[async_trait]
impl PageBridge for StaticBridge {
    async fn fetch(&self, request: BridgeRequest) -> Result<HttpResponse, ProviderError> {
        self.prepared.lock().push(request.prepare.clone());
        self.transports.lock().push(request.transport);
        self.http.answer(request.request)
    }

    async fn evaluate(&self, function: &str) -> Result<serde_json::Value, ProviderError> {
        self.evaluated.lock().push(function.to_owned());
        self.evaluations
            .lock()
            .pop_front()
            .unwrap_or(Ok(serde_json::Value::Null))
    }
}

/// A logged-out session using `http` and no bridge.
pub fn guest_session(http: Arc<dyn HttpClient>) -> Session {
    Session {
        identity: SessionIdentity::Guest,
        http,
        bridge: None,
        locale: Locale::default(),
    }
}

/// A logged-out session whose requests go through `bridge`.
pub fn bridge_session(bridge: Arc<dyn PageBridge>) -> Session {
    Session {
        identity: SessionIdentity::Guest,
        http: Arc::new(StaticHttp::default()),
        bridge: Some(bridge),
        locale: Locale::default(),
    }
}
