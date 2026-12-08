//! Connects the providers' [`PageBridge`] transport to the webbridge plugin.

use std::fmt;
use std::time::Duration;

use async_trait::async_trait;
use doomscroll_core::ProviderError;
use doomscroll_core::transport::{
    Body, BridgeRequest, BridgeTransport, HttpRequest, HttpResponse, PageBridge,
};
use tauri::{AppHandle, Runtime};
use tauri_plugin_webbridge::{
    Error as BridgeError, FetchRequest, SessionId, Transport, WebBridgeExt,
};

/// How long one in-page request may take.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
/// How long a script that looks at the page may take.
const SCRIPT_TIMEOUT: Duration = Duration::from_secs(10);

/// A [`PageBridge`] backed by one open webbridge session.
pub struct TauriPageBridge<R: Runtime> {
    app: AppHandle<R>,
    session: SessionId,
}

impl<R: Runtime> TauriPageBridge<R> {
    pub const fn new(app: AppHandle<R>, session: SessionId) -> Self {
        Self { app, session }
    }

    pub const fn session(&self) -> &SessionId {
        &self.session
    }
}

impl<R: Runtime> fmt::Debug for TauriPageBridge<R> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TauriPageBridge")
            .field("session", &self.session)
            .finish_non_exhaustive()
    }
}

#[async_trait]
impl<R: Runtime> PageBridge for TauriPageBridge<R> {
    async fn fetch(&self, request: BridgeRequest) -> Result<HttpResponse, ProviderError> {
        let response = self
            .app
            .webbridge()
            .fetch(
                &self.session,
                to_fetch_request(request.request, request.transport),
                request.prepare.as_deref(),
                REQUEST_TIMEOUT,
            )
            .await
            .map_err(to_provider_error)?;
        Ok(HttpResponse {
            status: response.status,
            headers: response.headers,
            body: response.body,
        })
    }

    async fn evaluate(&self, function: &str) -> Result<serde_json::Value, ProviderError> {
        self.app
            .webbridge()
            .run(&self.session, function, SCRIPT_TIMEOUT)
            .await
            .map_err(|error| match error {
                // A thrown error is the script's answer, not a network failure.
                BridgeError::Script(message) => ProviderError::bridge(message),
                other => to_provider_error(other),
            })
    }
}

/// Encodes the request body the way the page's `fetch` expects it.
pub fn to_fetch_request(request: HttpRequest, transport: BridgeTransport) -> FetchRequest {
    let (body, content_type) = match request.body {
        Some(Body::Json(json)) => (Some(json.to_string()), "application/json"),
        Some(Body::Form(form)) => (
            Some(
                url::form_urlencoded::Serializer::new(String::new())
                    .extend_pairs(form)
                    .finish(),
            ),
            "application/x-www-form-urlencoded",
        ),
        None => (None, ""),
    };
    let mut headers = request.headers;
    if body.is_some()
        && !headers
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("content-type"))
    {
        headers.push(("content-type".into(), content_type.into()));
    }
    FetchRequest {
        url: request.url.into(),
        method: request.method.as_str().into(),
        headers,
        body,
        transport: match transport {
            BridgeTransport::Fetch => Transport::Fetch,
            BridgeTransport::Xhr => Transport::Xhr,
        },
    }
}

/// Maps a plugin failure to the provider error the engine understands.
pub fn to_provider_error(error: BridgeError) -> ProviderError {
    match error {
        // `fetch` rejects on network failures, so these are network errors.
        BridgeError::Script(message) => ProviderError::network(message),
        BridgeError::Timeout(_) => ProviderError::network("the request timed out"),
        // The provider's page could not set the request up (for example its
        // security script never loaded); a fresh page is the way out.
        BridgeError::Prepare(message) => ProviderError::bridge(message),
        other => ProviderError::bridge(other.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use url::Url;

    use super::*;

    fn url() -> Url {
        Url::parse("https://example.com/api").unwrap()
    }

    #[test]
    fn encodes_json_and_form_bodies() {
        let json = to_fetch_request(
            HttpRequest::post_json(url(), serde_json::json!({ "a": 1 })),
            BridgeTransport::Fetch,
        );
        assert_eq!(json.method, "POST");
        assert_eq!(json.body.as_deref(), Some("{\"a\":1}"));
        assert_eq!(
            json.headers,
            [("content-type".into(), "application/json".into())]
        );

        let mut form = HttpRequest::post_form(url(), vec![("q".into(), "a b".into())]);
        form.headers.clear();
        let form = to_fetch_request(form, BridgeTransport::Fetch);
        assert_eq!(form.body.as_deref(), Some("q=a+b"));
        assert_eq!(
            form.headers,
            [(
                "content-type".into(),
                "application/x-www-form-urlencoded".into()
            )]
        );
    }

    #[test]
    fn maps_plugin_failures_to_provider_errors() {
        assert!(matches!(
            to_provider_error(BridgeError::Script("Failed to fetch".into())),
            ProviderError::Network { .. }
        ));
        // Only a fresh page helps when the page cannot set requests up.
        assert!(matches!(
            to_provider_error(BridgeError::Prepare("no SDK".into())),
            ProviderError::Bridge { .. }
        ));
        assert!(matches!(
            to_provider_error(BridgeError::SessionClosed),
            ProviderError::Bridge { .. }
        ));
    }

    #[test]
    fn leaves_get_requests_without_body() {
        let get = to_fetch_request(
            HttpRequest::get(url()).header("accept", "*/*"),
            BridgeTransport::Xhr,
        );
        assert_eq!(get.transport, Transport::Xhr);
        assert_eq!(get.method, "GET");
        assert_eq!(get.url, "https://example.com/api");
        assert_eq!(get.body, None);
        assert_eq!(get.headers, [("accept".into(), "*/*".into())]);
    }
}
