//! Instagram Reels.
//!
//! Instagram serves almost nothing to logged-out clients, so most sources
//! require signing in. Requests run through the hidden [`PageBridge`]
//! session so they carry the account's cookies and CSRF token exactly like
//! Instagram's own web client.
//!
//! [`PageBridge`]: doomscroll_core::transport::PageBridge

mod parse;

use async_trait::async_trait;
use doomscroll_core::provider::{
    AuthRequirement, Cursor, LoginSpec, MediaPolicy, Page, Provider, ProviderDescriptor,
    SourceSupport,
};
use doomscroll_core::source::{FeedSource, SourceKind};
use doomscroll_core::transport::{BridgeRequest, BridgeTransport, HttpRequest, Session};
use doomscroll_core::{ProviderError, ProviderId};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

pub use self::parse::{media_page, parse_media};

const ORIGIN: &str = "https://www.instagram.com";
const PAGE_SIZE: &str = "12";
/// The in-page request preparation script (see `prepare.js`).
pub const PREPARE_SCRIPT: &str = include_str!("prepare.js");

/// Pagination state, serialized into the opaque [`Cursor`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "list", rename_all = "camelCase")]
enum State {
    Discover {
        max_id: Option<String>,
    },
    User {
        user_id: String,
        max_id: Option<String>,
    },
    Tag {
        max_id: Option<String>,
    },
}

/// The Instagram Reels provider.
#[derive(Debug)]
pub struct Instagram {
    descriptor: ProviderDescriptor,
}

impl Default for Instagram {
    fn default() -> Self {
        Self::new()
    }
}

impl Instagram {
    pub fn new() -> Self {
        Self {
            descriptor: ProviderDescriptor {
                id: ProviderId::Instagram,
                name: "Instagram Reels".into(),
                origin: format!("{ORIGIN}/"),
                sources: vec![
                    SourceSupport::new(SourceKind::ForYou, AuthRequirement::Required),
                    SourceSupport::new(SourceKind::Creator, AuthRequirement::Required),
                    SourceSupport::new(SourceKind::Hashtag, AuthRequirement::Required)
                        .experimental(),
                ],
                login: LoginSpec {
                    url: format!("{ORIGIN}/accounts/login/"),
                    cookie_url: ORIGIN.into(),
                    session_cookies: vec!["sessionid".into(), "ds_user_id".into()],
                },
                requires_bridge: true,
                media: MediaPolicy {
                    allowed_hosts: vec!["cdninstagram.com".into(), "fbcdn.net".into()],
                    referer: Some(format!("{ORIGIN}/")),
                    send_cookies: false,
                },
            },
        }
    }

    async fn send(&self, session: &Session, request: HttpRequest) -> Result<Value, ProviderError> {
        let endpoint = request.url.path().to_owned();
        let response = session
            .bridge()?
            .fetch(BridgeRequest {
                request: request.header("accept", "*/*"),
                prepare: Some(PREPARE_SCRIPT.to_owned()),
                transport: BridgeTransport::Fetch,
            })
            .await?;
        // Several different answers end up as the same error (a 429 and a
        // "please wait" message are both rate limits), so the log keeps
        // what Instagram actually said.
        if let Some(reply) = parse::failure(response.status, &response.body) {
            tracing::warn!(
                status = response.status,
                %endpoint,
                %reply,
                "Instagram did not accept a request"
            );
        }
        if parse::is_missing_page(response.status, &response.body) {
            // Not a rate limit, whatever the status says: Instagram's web
            // client no longer uses this endpoint.
            return Err(ProviderError::parse(format!(
                "Instagram no longer answers {endpoint}"
            )));
        }
        if matches!(response.status, 400 | 401 | 403) && response.body.contains("login_required") {
            return Err(ProviderError::SessionExpired);
        }
        let response = response.error_for_status()?;
        if response.body.trim_start().starts_with('<') {
            // An HTML page instead of JSON means we were redirected to login.
            return Err(ProviderError::SessionExpired);
        }
        response.json()
    }

    fn url(path: &str) -> Url {
        Url::parse(&format!("{ORIGIN}{path}")).expect("static URL is valid")
    }

    async fn initial_state(
        &self,
        session: &Session,
        source: &FeedSource,
    ) -> Result<State, ProviderError> {
        Ok(match source {
            FeedSource::ForYou => State::Discover { max_id: None },
            FeedSource::Creator { handle } => {
                let mut url = Self::url("/api/v1/users/web_profile_info/");
                url.query_pairs_mut().append_pair("username", handle);
                let profile = self.send(session, HttpRequest::get(url)).await?;
                State::User {
                    user_id: parse::user_id(&profile)?,
                    max_id: None,
                }
            }
            FeedSource::Hashtag { .. } => State::Tag { max_id: None },
            FeedSource::Following | FeedSource::Search { .. } => {
                return Err(ProviderError::Unsupported {
                    source_kind: source.kind(),
                });
            }
        })
    }
}

#[async_trait]
impl Provider for Instagram {
    fn descriptor(&self) -> &ProviderDescriptor {
        &self.descriptor
    }

    async fn fetch_page(
        &self,
        session: &Session,
        source: &FeedSource,
        cursor: Option<&Cursor>,
    ) -> Result<Page, ProviderError> {
        let state = match cursor {
            Some(cursor) => cursor.decode()?,
            None => self.initial_state(session, source).await?,
        };

        let (page, next) = match &state {
            State::Discover { max_id } => {
                let mut form = vec![
                    ("page_size".to_owned(), PAGE_SIZE.to_owned()),
                    (
                        "container_module".to_owned(),
                        "clips_viewer_clips_tab".to_owned(),
                    ),
                ];
                if let Some(max_id) = max_id {
                    form.push(("max_id".into(), max_id.clone()));
                }
                let response = self
                    .send(
                        session,
                        HttpRequest::post_form(Self::url("/api/v1/clips/discover/"), form),
                    )
                    .await?;
                let page = parse::media_page(&response)?;
                let next = page.next_max_id.clone().map(|max_id| State::Discover {
                    max_id: Some(max_id),
                });
                (page, next)
            }
            State::User { user_id, max_id } => {
                let mut form = vec![
                    ("target_user_id".to_owned(), user_id.clone()),
                    ("page_size".to_owned(), PAGE_SIZE.to_owned()),
                    ("include_feed_video".to_owned(), "true".to_owned()),
                ];
                if let Some(max_id) = max_id {
                    form.push(("max_id".into(), max_id.clone()));
                }
                let response = self
                    .send(
                        session,
                        HttpRequest::post_form(Self::url("/api/v1/clips/user/"), form),
                    )
                    .await?;
                let page = parse::media_page(&response)?;
                let next = page.next_max_id.clone().map(|max_id| State::User {
                    user_id: user_id.clone(),
                    max_id: Some(max_id),
                });
                (page, next)
            }
            State::Tag { max_id } => {
                let FeedSource::Hashtag { tag } = source else {
                    return Err(ProviderError::parse("hashtag cursor used for another feed"));
                };
                let mut form = vec![
                    ("tab".to_owned(), "clips".to_owned()),
                    ("page_size".to_owned(), PAGE_SIZE.to_owned()),
                ];
                if let Some(max_id) = max_id {
                    form.push(("max_id".into(), max_id.clone()));
                }
                let mut path = String::from("/api/v1/tags/");
                path.push_str(
                    &url::form_urlencoded::byte_serialize(tag.as_bytes()).collect::<String>(),
                );
                path.push_str("/sections/");
                let response = self
                    .send(session, HttpRequest::post_form(Self::url(&path), form))
                    .await?;
                let page = parse::media_page(&response)?;
                let next = page.next_max_id.clone().map(|max_id| State::Tag {
                    max_id: Some(max_id),
                });
                (page, next)
            }
        };

        Ok(Page {
            items: page.items,
            next: next.map(|state| Cursor::encode(&state)),
        })
    }
}
