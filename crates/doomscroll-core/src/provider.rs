//! The provider abstraction implemented by every supported platform.

use std::fmt;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::ProviderError;
use crate::ids::ProviderId;
use crate::model::FeedItem;
use crate::source::{FeedSource, SourceKind};
use crate::transport::Session;

/// Static information about a provider, shown in the UI and used to set up
/// sessions, logins and the media proxy.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProviderDescriptor {
    pub id: ProviderId,
    pub name: String,
    /// The provider's website origin. Hidden bridge sessions are loaded here.
    pub origin: String,
    /// Feed sources this provider can serve.
    pub sources: Vec<SourceSupport>,
    pub login: LoginSpec,
    /// Whether the provider needs the in-page bridge (as opposed to plain HTTP).
    pub requires_bridge: bool,
    pub media: MediaPolicy,
}

impl ProviderDescriptor {
    pub fn support_for(&self, kind: SourceKind) -> Option<&SourceSupport> {
        self.sources.iter().find(|s| s.kind == kind)
    }
}

/// Whether a source kind is available and if it needs an account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SourceSupport {
    pub kind: SourceKind,
    pub auth: AuthRequirement,
    /// Less reliable; the provider changes this API often.
    pub experimental: bool,
}

impl SourceSupport {
    pub const fn new(kind: SourceKind, auth: AuthRequirement) -> Self {
        Self {
            kind,
            auth,
            experimental: false,
        }
    }

    #[must_use]
    pub const fn experimental(mut self) -> Self {
        self.experimental = true;
        self
    }
}

/// How a source relates to signing in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AuthRequirement {
    /// Works the same with or without an account.
    None,
    /// Works logged out; signing in personalizes it.
    Optional,
    /// Only works with an account.
    Required,
}

/// How to sign in to a provider.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LoginSpec {
    /// The provider's own sign-in page, shown in a dedicated login window.
    pub url: String,
    /// The URL whose cookies are inspected to detect a successful login.
    pub cookie_url: String,
    /// The login is complete once all of these cookies exist.
    pub session_cookies: Vec<String>,
}

/// How the media proxy must request this provider's media.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MediaPolicy {
    /// Hosts (or parent domains) media may be loaded from. Requests for any
    /// other host are rejected by the proxy.
    pub allowed_hosts: Vec<String>,
    /// `Referer` header to send, if the CDN checks it.
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub referer: Option<String>,
    /// Whether the account's cookies must accompany media requests.
    pub send_cookies: bool,
}

impl MediaPolicy {
    /// Whether `host` is one of, or a subdomain of, the allowed hosts.
    pub fn allows_host(&self, host: &str) -> bool {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        self.allowed_hosts.iter().any(|allowed| {
            host == *allowed
                || host
                    .strip_suffix(allowed.as_str())
                    .is_some_and(|prefix| prefix.ends_with('.'))
        })
    }
}

/// Opaque pagination state produced by a provider.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Cursor(pub String);

impl Cursor {
    /// Encodes any serializable state.
    pub fn encode<T: Serialize>(state: &T) -> Self {
        Self(serde_json::to_string(state).unwrap_or_default())
    }

    /// Decodes state produced by [`Cursor::encode`].
    pub fn decode<T: for<'de> Deserialize<'de>>(&self) -> Result<T, ProviderError> {
        serde_json::from_str(&self.0).map_err(|e| ProviderError::parse(format!("bad cursor: {e}")))
    }
}

/// One page of results.
#[derive(Debug, Clone, PartialEq)]
pub struct Page {
    pub items: Vec<FeedItem>,
    /// `None` when the feed is exhausted.
    pub next: Option<Cursor>,
}

impl Page {
    pub const fn end() -> Self {
        Self {
            items: Vec::new(),
            next: None,
        }
    }
}

/// A content provider (TikTok, Instagram, YouTube, ...).
#[async_trait]
pub trait Provider: Send + Sync + fmt::Debug {
    fn descriptor(&self) -> &ProviderDescriptor;

    fn id(&self) -> ProviderId {
        self.descriptor().id
    }

    /// Fetches one page of `source`, continuing from `cursor`.
    async fn fetch_page(
        &self,
        session: &Session,
        source: &FeedSource,
        cursor: Option<&Cursor>,
    ) -> Result<Page, ProviderError>;

    /// Validates that `source` is supported for the given session.
    fn check_source(&self, source: &FeedSource, signed_in: bool) -> Result<(), ProviderError> {
        let support =
            self.descriptor()
                .support_for(source.kind())
                .ok_or(ProviderError::Unsupported {
                    source_kind: source.kind(),
                })?;
        if support.auth == AuthRequirement::Required && !signed_in {
            return Err(ProviderError::AuthRequired);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_policy_matches_subdomains_only() {
        let policy = MediaPolicy {
            allowed_hosts: vec!["tiktokcdn.com".into()],
            referer: None,
            send_cookies: false,
        };
        assert!(policy.allows_host("tiktokcdn.com"));
        assert!(policy.allows_host("v16-webapp.tiktokcdn.com"));
        assert!(policy.allows_host("V16.TIKTOKCDN.COM."));
        assert!(!policy.allows_host("eviltiktokcdn.com"));
        assert!(!policy.allows_host("tiktokcdn.com.evil.net"));
    }

    #[test]
    fn cursor_round_trips() {
        #[derive(Serialize, Deserialize, PartialEq, Debug)]
        struct State {
            offset: u32,
        }
        let cursor = Cursor::encode(&State { offset: 7 });
        assert_eq!(cursor.decode::<State>().unwrap(), State { offset: 7 });
        assert!(Cursor("nope".into()).decode::<State>().is_err());
    }
}
