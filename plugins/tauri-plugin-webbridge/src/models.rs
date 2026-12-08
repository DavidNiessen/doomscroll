//! Types shared by the desktop and mobile implementations.
//!
//! Everything here crosses the boundary to Kotlin and Swift as JSON, so the
//! serde representation is part of the plugin's contract.

use std::fmt;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use url::Url;
use uuid::Uuid;

/// Where a webview keeps its cookies and storage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Profile {
    /// Kept in memory and discarded when the last webview using it closes.
    Ephemeral,
    /// Stored on disk and shared by every webview with the same id, such as
    /// a login window and the hidden session of the same account.
    Persistent { id: Uuid },
}

/// Identifies an open bridge session.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SessionId(String);

impl SessionId {
    pub(crate) fn new() -> Self {
        Self(format!(
            "{}{}",
            crate::LABEL_PREFIX,
            Uuid::new_v4().simple()
        ))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for SessionId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// How to open a hidden session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionOptions {
    /// The page to load. Requests run in this page's context.
    pub url: Url,
    pub profile: Profile,
    /// Overrides the webview's user agent.
    pub user_agent: Option<String>,
    /// Registrable domains (e.g. `tiktok.com`) the session may navigate to
    /// and answer from. Subdomains are included.
    pub allowed_hosts: Vec<String>,
    /// How long to wait for the first page load.
    pub load_timeout: Duration,
}

impl SessionOptions {
    pub fn new(url: Url, profile: Profile) -> Self {
        let allowed_hosts = url.host_str().map(registrable).into_iter().collect();
        Self {
            url,
            profile,
            user_agent: None,
            allowed_hosts,
            load_timeout: Duration::from_secs(30),
        }
    }

    /// Whether `url` is an https URL on one of the allowed hosts.
    pub fn allows(&self, url: &Url) -> bool {
        url.scheme() == "https"
            && url
                .host_str()
                .is_some_and(|host| host_allowed(&self.allowed_hosts, host))
    }
}

/// Strips a leading `www.` so `www.tiktok.com` allows all of `tiktok.com`.
fn registrable(host: &str) -> String {
    host.strip_prefix("www.").unwrap_or(host).to_owned()
}

/// `host` equals one of `allowed` or is a subdomain of one.
pub(crate) fn host_allowed(allowed: &[String], host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    allowed.iter().any(|domain| {
        let domain = domain.trim_start_matches('.').to_ascii_lowercase();
        host == domain
            || host
                .strip_suffix(&domain)
                .is_some_and(|rest| rest.ends_with('.'))
    })
}

/// How the page sends a [`FetchRequest`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    /// The page's `fetch`.
    #[default]
    Fetch,
    /// An `XMLHttpRequest`, for sites whose scripts only sign those (they
    /// hook `XMLHttpRequest` the way their own HTTP client uses it).
    Xhr,
}

/// An HTTP request to run inside the page, as the page's own scripts would.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FetchRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(default)]
    pub transport: Transport,
}

impl FetchRequest {
    pub fn get(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            method: "GET".into(),
            headers: Vec::new(),
            body: None,
            transport: Transport::Fetch,
        }
    }
}

/// The page's answer to a [`FetchRequest`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FetchResponse {
    pub status: u16,
    /// The final URL after redirects.
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

/// What an in-page script reports back: `{ ok: value }`, `{ error: message }`,
/// or `{ prepare: message }` when a request's prepare function failed and
/// the request was never sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScriptResult {
    Ok(serde_json::Value),
    Error(String),
    Prepare(String),
}

impl ScriptResult {
    /// The successful value as `T`, or the script's error.
    pub(crate) fn into_result<T: serde::de::DeserializeOwned>(self) -> crate::Result<T> {
        match self {
            Self::Ok(value) => serde_json::from_value(value)
                .map_err(|error| crate::Error::InvalidResult(error.to_string())),
            Self::Error(message) => Err(crate::Error::Script(message)),
            Self::Prepare(message) => Err(crate::Error::Prepare(message)),
        }
    }
}

/// A cookie read from a webview's store.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cookie {
    pub name: String,
    pub value: String,
    pub domain: Option<String>,
    pub path: Option<String>,
    #[serde(default)]
    pub secure: bool,
    #[serde(default)]
    pub http_only: bool,
    /// Expiry as Unix seconds; `None` for session cookies.
    pub expires: Option<i64>,
}

impl fmt::Debug for Cookie {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Cookie values are credentials and must not end up in logs.
        f.debug_struct("Cookie")
            .field("name", &self.name)
            .field("domain", &self.domain)
            .field("path", &self.path)
            .finish_non_exhaustive()
    }
}

/// How to show a sign-in page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginOptions {
    pub url: Url,
    /// Must be [`Profile::Persistent`] so the session outlives the window.
    pub profile: Profile,
    pub title: String,
    pub user_agent: Option<String>,
    /// The URL whose cookies prove a successful sign-in.
    pub cookie_url: Url,
    /// All of these cookies must be present (and non-empty) after sign-in.
    pub session_cookies: Vec<String>,
}

/// How a sign-in attempt ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoginOutcome {
    /// The session cookies appeared; holds every cookie for `cookie_url`.
    SignedIn { cookies: Vec<Cookie> },
    /// The user closed the window first.
    Cancelled,
}

/// Whether `cookies` contain every cookie in `required` with a value. On
/// mobile, the native sign-in screens make this check themselves.
#[cfg(any(desktop, test))]
pub(crate) fn has_session(cookies: &[Cookie], required: &[String]) -> bool {
    !required.is_empty()
        && required.iter().all(|name| {
            cookies
                .iter()
                .any(|c| &c.name == name && !c.value.is_empty())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cookie(name: &str, value: &str) -> Cookie {
        Cookie {
            name: name.into(),
            value: value.into(),
            domain: None,
            path: None,
            secure: true,
            http_only: true,
            expires: None,
        }
    }

    #[test]
    fn matches_hosts_and_subdomains_only() {
        let allowed = vec!["tiktok.com".to_owned()];
        assert!(host_allowed(&allowed, "tiktok.com"));
        assert!(host_allowed(&allowed, "www.TikTok.com"));
        assert!(host_allowed(&allowed, "m.tiktok.com."));
        assert!(!host_allowed(&allowed, "nottiktok.com"));
        assert!(!host_allowed(&allowed, "tiktok.com.evil.example"));
    }

    #[test]
    fn options_default_to_the_page_domain_over_https() {
        let options = SessionOptions::new(
            Url::parse("https://www.tiktok.com/explore").unwrap(),
            Profile::Ephemeral,
        );
        assert_eq!(options.allowed_hosts, ["tiktok.com"]);
        assert!(options.allows(&Url::parse("https://www.tiktok.com/api/").unwrap()));
        assert!(!options.allows(&Url::parse("http://www.tiktok.com/").unwrap()));
        assert!(!options.allows(&Url::parse("https://example.com/").unwrap()));
    }

    #[test]
    fn session_needs_every_required_cookie() {
        let required = vec!["sessionid".to_owned(), "csrftoken".to_owned()];
        assert!(!has_session(&[cookie("sessionid", "x")], &required));
        assert!(!has_session(
            &[cookie("sessionid", ""), cookie("csrftoken", "y")],
            &required
        ));
        assert!(has_session(
            &[cookie("sessionid", "x"), cookie("csrftoken", "y")],
            &required
        ));
        assert!(!has_session(&[cookie("sessionid", "x")], &[]));
    }

    #[test]
    fn converts_script_results() {
        let ok = ScriptResult::Ok(serde_json::json!("agent"));
        assert_eq!(ok.into_result::<String>().unwrap(), "agent");
        let wrong = ScriptResult::Ok(serde_json::json!(5));
        assert!(matches!(
            wrong.into_result::<String>(),
            Err(crate::Error::InvalidResult(_))
        ));
        let failed = ScriptResult::Error("boom".into());
        assert!(matches!(
            failed.into_result::<String>(),
            Err(crate::Error::Script(message)) if message == "boom"
        ));
    }

    #[test]
    fn cookie_debug_hides_values() {
        assert!(!format!("{:?}", cookie("sessionid", "secret")).contains("secret"));
    }

    #[test]
    fn serializes_profiles_for_native_code() {
        let id = Uuid::nil();
        assert_eq!(
            serde_json::to_value(Profile::Persistent { id }).unwrap(),
            serde_json::json!({ "kind": "persistent", "id": id.to_string() })
        );
        assert_eq!(
            serde_json::to_value(Profile::Ephemeral).unwrap(),
            serde_json::json!({ "kind": "ephemeral" })
        );
    }
}
