//! TikTok.
//!
//! TikTok's web API only answers requests signed by its in-page security
//! SDK, so all requests go through the hidden [`PageBridge`] session loaded
//! on tiktok.com, with the page's own `fetch`: the SDK hooks it and adds the
//! session token and the signatures itself. Video files are fetched by the
//! media proxy with the same session's cookies.
//!
//! A creator is looked up the way TikTok's web client does it, in the data
//! their profile page comes with; `/api/user/detail/` no longer answers.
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

use self::parse::ItemPage;
pub use self::parse::{item_page, parse_item};

const ORIGIN: &str = "https://www.tiktok.com";
const PAGE_SIZE: u32 = 16;
/// What a browser sends when it opens a page; TikTok answers anything else
/// with a page that lacks its data.
const DOCUMENT_ACCEPT: &str = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
/// The in-page request preparation script (see `prepare.js`).
pub const PREPARE_SCRIPT: &str = include_str!("prepare.js");
/// Looks at the page after a refusal (see `check.js`).
pub const CHECK_SCRIPT: &str = include_str!("check.js");

/// Pagination state, serialized into the opaque [`Cursor`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "list", rename_all = "camelCase")]
enum State {
    /// Recommendation feeds have no cursor; TikTok tracks what it served.
    Recommend {
        page: u32,
    },
    Following {
        cursor: String,
    },
    Challenge {
        id: String,
        cursor: String,
    },
    Creator {
        sec_uid: String,
        cursor: String,
    },
    Search {
        offset: String,
        search_id: Option<String>,
    },
}

/// An API path plus its list-specific query parameters.
type ApiRequest<'a> = (&'static str, Vec<(&'static str, &'a str)>);

impl State {
    /// Endpoint and list-specific query parameters of the next page.
    fn request<'a>(
        &'a self,
        source: &'a FeedSource,
        count: &'a str,
    ) -> Result<ApiRequest<'a>, ProviderError> {
        Ok(match self {
            Self::Recommend { page } => (
                "/api/recommend/item_list/",
                vec![
                    ("count", count),
                    ("from_page", "fyp"),
                    // TikTok distinguishes the first pull from refills.
                    ("pullType", if *page == 0 { "1" } else { "2" }),
                    ("itemID", "1"),
                ],
            ),
            Self::Following { cursor } => (
                "/api/following/item_list/",
                vec![
                    ("count", count),
                    ("cursor", cursor),
                    ("from_page", "following"),
                ],
            ),
            Self::Challenge { id, cursor } => (
                "/api/challenge/item_list/",
                vec![
                    ("challengeID", id),
                    ("count", count),
                    ("cursor", cursor),
                    ("from_page", "hashtag"),
                ],
            ),
            Self::Creator { sec_uid, cursor } => (
                "/api/post/item_list/",
                vec![
                    ("secUid", sec_uid),
                    ("count", count),
                    ("cursor", cursor),
                    ("coverFormat", "2"),
                    ("from_page", "user"),
                    ("needPinnedItemIds", "true"),
                    ("post_item_list_request_type", "0"),
                ],
            ),
            Self::Search { offset, search_id } => {
                let FeedSource::Search { query } = source else {
                    return Err(ProviderError::parse("search cursor used for another feed"));
                };
                let mut params = vec![
                    ("keyword", query.as_str()),
                    ("offset", offset.as_str()),
                    ("count", count),
                    ("from_page", "search"),
                ];
                if let Some(search_id) = search_id {
                    params.push(("search_id", search_id.as_str()));
                }
                ("/api/search/item/full/", params)
            }
        })
    }

    /// The state that loads the page after `page`, or `None` at the end.
    fn advance(&self, page: &ItemPage, response: &Value) -> Option<Self> {
        let next_cursor = || page.cursor.clone().filter(|_| page.has_more);
        match self {
            // The recommendation feed is endless while TikTok has more.
            Self::Recommend { page: n } => page.has_more.then_some(Self::Recommend { page: n + 1 }),
            Self::Following { .. } => next_cursor().map(|cursor| Self::Following { cursor }),
            Self::Challenge { id, .. } => next_cursor().map(|cursor| Self::Challenge {
                id: id.clone(),
                cursor,
            }),
            Self::Creator { sec_uid, .. } => next_cursor().map(|cursor| Self::Creator {
                sec_uid: sec_uid.clone(),
                cursor,
            }),
            Self::Search { search_id, .. } => next_cursor().map(|offset| Self::Search {
                offset,
                // Follow-up pages must reference the search session.
                search_id: response
                    .pointer("/extra/logid")
                    .or_else(|| response.pointer("/log_pb/impr_id"))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .or_else(|| search_id.clone()),
            }),
        }
    }
}

/// The TikTok provider.
#[derive(Debug)]
pub struct TikTok {
    descriptor: ProviderDescriptor,
}

impl Default for TikTok {
    fn default() -> Self {
        Self::new()
    }
}

impl TikTok {
    pub fn new() -> Self {
        Self {
            descriptor: ProviderDescriptor {
                id: ProviderId::TikTok,
                name: "TikTok".into(),
                origin: format!("{ORIGIN}/explore"),
                sources: vec![
                    SourceSupport::new(SourceKind::ForYou, AuthRequirement::Optional),
                    SourceSupport::new(SourceKind::Following, AuthRequirement::Required)
                        .experimental(),
                    SourceSupport::new(SourceKind::Hashtag, AuthRequirement::None),
                    SourceSupport::new(SourceKind::Creator, AuthRequirement::None),
                    SourceSupport::new(SourceKind::Search, AuthRequirement::Optional)
                        .experimental(),
                ],
                login: LoginSpec {
                    url: format!("{ORIGIN}/login"),
                    cookie_url: ORIGIN.into(),
                    session_cookies: vec!["sessionid".into()],
                },
                requires_bridge: true,
                media: MediaPolicy {
                    allowed_hosts: [
                        "tiktok.com",
                        "tiktokcdn.com",
                        "tiktokcdn-us.com",
                        "tiktokcdn-eu.com",
                        "tiktokv.com",
                        "tiktokv.us",
                        "tiktokv.eu",
                        "ibyteimg.com",
                        "ibytedtos.com",
                        "byteoversea.com",
                        "muscdn.com",
                    ]
                    .map(str::to_owned)
                    .to_vec(),
                    referer: Some(format!("{ORIGIN}/")),
                    send_cookies: true,
                },
            },
        }
    }

    /// Builds an API URL: the web app's id and the request's own parameters.
    /// Everything that describes the browser is added in the page, copied
    /// from TikTok's own requests (see `prepare.js`).
    fn api_url(path: &str, query: &[(&str, &str)]) -> Url {
        let mut url = Url::parse(&format!("{ORIGIN}{path}")).expect("static URL is valid");
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("aid", "1988");
            for (key, value) in query {
                pairs.append_pair(key, value);
            }
        }
        url
    }

    async fn get(
        &self,
        session: &Session,
        path: &str,
        query: &[(&str, &str)],
    ) -> Result<Value, ProviderError> {
        let request = BridgeRequest {
            request: HttpRequest::get(Self::api_url(path, query))
                .header("accept", "application/json, text/plain, */*"),
            prepare: Some(PREPARE_SCRIPT.to_owned()),
            // Like TikTok's own client, so its SDK signs the request.
            transport: BridgeTransport::Fetch,
        };
        let response = session.bridge()?.fetch(request).await?.error_for_status()?;
        if response.body.trim().is_empty() {
            // TikTok answers refused requests with an empty 200.
            return Err(ProviderError::refused("TikTok returned an empty response"));
        }
        response.json()
    }

    /// The data a creator's profile page comes with: what TikTok's web
    /// client shows the profile from.
    async fn profile(&self, session: &Session, handle: &str) -> Result<Value, ProviderError> {
        let mut url = Url::parse(ORIGIN).expect("static URL is valid");
        url.path_segments_mut()
            .expect("an https URL has path segments")
            .push(&format!("@{handle}"));
        let request = BridgeRequest {
            request: HttpRequest::get(url).header("accept", DOCUMENT_ACCEPT),
            // A page, not an API request: nothing to add, nothing to sign.
            prepare: None,
            transport: BridgeTransport::Fetch,
        };
        let response = session.bridge()?.fetch(request).await?.error_for_status()?;
        parse::profile_detail(&response.body)
    }

    async fn initial_state(
        &self,
        session: &Session,
        source: &FeedSource,
    ) -> Result<State, ProviderError> {
        Ok(match source {
            FeedSource::ForYou => State::Recommend { page: 0 },
            FeedSource::Following => State::Following { cursor: "0".into() },
            FeedSource::Hashtag { tag } => {
                let detail = self
                    .get(session, "/api/challenge/detail/", &[("challengeName", tag)])
                    .await?;
                State::Challenge {
                    id: parse::challenge_id(&detail)?,
                    cursor: "0".into(),
                }
            }
            FeedSource::Creator { handle } => {
                let detail = self.profile(session, handle).await?;
                State::Creator {
                    sec_uid: parse::sec_uid(&detail)?,
                    cursor: "0".into(),
                }
            }
            FeedSource::Search { .. } => State::Search {
                offset: "0".into(),
                search_id: None,
            },
        })
    }
}

#[async_trait]
impl Provider for TikTok {
    fn descriptor(&self) -> &ProviderDescriptor {
        &self.descriptor
    }

    async fn fetch_page(
        &self,
        session: &Session,
        source: &FeedSource,
        cursor: Option<&Cursor>,
    ) -> Result<Page, ProviderError> {
        match self.load_page(session, source, cursor).await {
            Err(ProviderError::Refused { message }) => {
                Err(Self::explain_refusal(session, message).await)
            }
            result => result,
        }
    }
}

impl TikTok {
    /// TikTok refuses requests the same way whether it distrusts the page
    /// or waits for the user to solve a verification check. Only the page
    /// itself tells the two apart.
    async fn explain_refusal(session: &Session, message: String) -> ProviderError {
        let page = match session.bridge() {
            Ok(bridge) => bridge.evaluate(CHECK_SCRIPT).await,
            Err(error) => Err(error),
        };
        let page = match page {
            Ok(page) => page,
            Err(error) => {
                tracing::debug!(%error, "could not look at the page after a refusal");
                return ProviderError::Refused { message };
            }
        };
        if page.get("verification").and_then(Value::as_bool) == Some(true) {
            return ProviderError::Challenge {
                message: format!("{message}; the page shows a verification check"),
            };
        }
        // Names and flags only: enough to tell an unsigned request apart
        // from a distrusted session in a user's log.
        // (Computed first: tracing's macros shadow `Value` with their own.)
        let field = |key: &str| page.get(key).unwrap_or(&Value::Null).to_string();
        let (sdk, ms_token, last_request) = (field("sdk"), field("msToken"), field("lastRequest"));
        let (signatures, repeated) = (field("signatures"), field("repeated"));
        let (parameters, template) = (field("parameters"), field("template"));
        let (missing, extra, device_id) = (field("missing"), field("extra"), field("deviceId"));
        tracing::warn!(
            %sdk,
            %ms_token,
            %last_request,
            %signatures,
            %repeated,
            %parameters,
            %template,
            %missing,
            %extra,
            %device_id,
            "TikTok refused a request"
        );
        ProviderError::Refused { message }
    }

    async fn load_page(
        &self,
        session: &Session,
        source: &FeedSource,
        cursor: Option<&Cursor>,
    ) -> Result<Page, ProviderError> {
        let state = match cursor {
            Some(cursor) => cursor.decode()?,
            None => self.initial_state(session, source).await?,
        };
        let count = PAGE_SIZE.to_string();
        let (path, query) = state.request(source, &count)?;
        let response = self.get(session, path, &query).await?;
        let page = parse::item_page(&response)?;
        let next_state = state.advance(&page, &response);

        Ok(Page {
            items: page.items,
            next: next_state.map(|state| Cursor::encode(&state)),
        })
    }
}
