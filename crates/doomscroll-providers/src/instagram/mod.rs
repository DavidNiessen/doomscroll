//! Instagram Reels.
//!
//! Instagram serves almost nothing to logged-out clients, so most sources
//! require signing in. Requests run through the hidden [`PageBridge`]
//! session so they carry the account's cookies and CSRF token exactly like
//! Instagram's own web client.
//!
//! The Reels tab loads the way Instagram's web client loads it. Its page
//! (`/reels/`) names the GraphQL query it starts with: the query's number,
//! which changes every few weeks, and the variables it is asked with. The
//! page also comes with the query's first answer. So the provider reads the
//! first reels and the query from that page, and asks the same query, with
//! the same variables and a cursor, for every page after it.
//!
//! [`PageBridge`]: doomscroll_core::transport::PageBridge

mod parse;

use async_trait::async_trait;
use doomscroll_core::provider::{
    AuthRequirement, Cursor, LoginSpec, MediaPolicy, Page, Provider, ProviderDescriptor,
    SourceSupport,
};
use doomscroll_core::source::{FeedSource, SourceKind};
use doomscroll_core::transport::{
    BridgeRequest, BridgeTransport, HttpRequest, Session, SessionIdentity,
};
use doomscroll_core::{ProviderError, ProviderId};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

use self::parse::{MediaPage, ReelsDocument, ReelsQuery};
pub use self::parse::{media_page, parse_media, reels_document, reels_page};

const ORIGIN: &str = "https://www.instagram.com";
const PAGE_SIZE: &str = "12";
/// Where GraphQL queries go unless the page says where it sends its own
/// (see `prepare.js`).
const GRAPHQL_PATH: &str = "/graphql/query";
/// The page of the Reels tab.
const REELS_PATH: &str = "/reels/";
/// What a browser sends when it opens a page. Instagram answers anything
/// else with a page that lacks its queries and their answers.
const DOCUMENT_ACCEPT: &str = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
/// The in-page request preparation script (see `prepare.js`).
pub const PREPARE_SCRIPT: &str = include_str!("prepare.js");

/// Pagination state, serialized into the opaque [`Cursor`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "list", rename_all = "camelCase")]
enum State {
    /// The Reels tab, before its page was read.
    ReelsStart,
    /// The Reels tab after its first reels. The page's query goes along, so
    /// every page of one feed asks the same query.
    Reels {
        query: ReelsQuery,
        after: String,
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
        // Facebook's endpoints may prefix JSON so a page cannot run it as a
        // script.
        let body = response.body.trim_start();
        let body = body.strip_prefix("for (;;);").unwrap_or(body);
        serde_json::from_str(body).map_err(|e| {
            let preview: String = body.chars().take(120).collect();
            ProviderError::parse(format!("{e} (body starts with {preview:?})"))
        })
    }

    /// Reads the Reels page: its query and, usually, its first reels.
    async fn reels_document(&self, session: &Session) -> Result<ReelsDocument, ProviderError> {
        let response = session
            .bridge()?
            .fetch(BridgeRequest {
                request: HttpRequest::get(Self::url(REELS_PATH)).header("accept", DOCUMENT_ACCEPT),
                // A page, asked for like a browser opening it: the headers
                // of an API request would get a page without its data.
                prepare: None,
                transport: BridgeTransport::Fetch,
            })
            .await?;
        if !(200..300).contains(&response.status)
            && let Some(reply) = parse::failure(response.status, &response.body)
        {
            tracing::warn!(
                status = response.status,
                endpoint = REELS_PATH,
                %reply,
                "Instagram did not accept a request"
            );
        }
        let document = parse::reels_document(&response.error_for_status()?.body);
        match &document {
            Ok(document) => {
                // Names and counts only; the variables' values stay out of
                // the log.
                let variables: Vec<&str> = document
                    .query
                    .variables
                    .keys()
                    .map(String::as_str)
                    .collect();
                tracing::info!(
                    doc_id = %document.query.doc_id,
                    name = %document.query.name,
                    ?variables,
                    signed_in = document.signed_in,
                    reels = document.first.as_ref().map(|first| first.items.len()),
                    "read Instagram's Reels page"
                );
            }
            Err(error) => tracing::warn!(%error, "could not read Instagram's Reels page"),
        }
        let document = document?;
        if matches!(session.identity, SessionIdentity::Account(_)) && !document.signed_in {
            // The page Instagram shows a visitor: the account's session is
            // over.
            return Err(ProviderError::SessionExpired);
        }
        Ok(document)
    }

    /// The first reels: the ones the Reels page came with, or else the
    /// answer to its query.
    async fn first_reels(
        &self,
        session: &Session,
    ) -> Result<(MediaPage, ReelsQuery), ProviderError> {
        let document = self.reels_document(session).await?;
        let page = match document.first {
            Some(page) => page,
            None => self.ask_reels(session, &document.query, None).await?,
        };
        Ok((page, document.query))
    }

    /// The reels after `after`. A query that fails (Instagram retired it or
    /// changed what it answers) is read from the Reels page once more and
    /// asked again.
    async fn more_reels(
        &self,
        session: &Session,
        query: ReelsQuery,
        after: &str,
    ) -> Result<(MediaPage, ReelsQuery), ProviderError> {
        let error = match self.ask_reels(session, &query, Some(after)).await {
            Err(ProviderError::Parse { message }) => message,
            result => return result.map(|page| (page, query)),
        };
        tracing::warn!(
            doc_id = %query.doc_id,
            name = %query.name,
            %error,
            "Instagram's Reels query failed; reading its page again"
        );
        let fresh = self.reels_document(session).await?.query;
        if fresh == query {
            return Err(ProviderError::parse(error));
        }
        let page = self.ask_reels(session, &fresh, Some(after)).await?;
        Ok((page, fresh))
    }

    /// Asks the Reels query the way the page does, from `after` on.
    async fn ask_reels(
        &self,
        session: &Session,
        query: &ReelsQuery,
        after: Option<&str>,
    ) -> Result<MediaPage, ProviderError> {
        let mut variables = query.variables.clone();
        if let Some(after) = after {
            variables.insert("after".to_owned(), Value::from(after));
        }
        let form = vec![
            ("doc_id".to_owned(), query.doc_id.clone()),
            ("fb_api_req_friendly_name".to_owned(), query.name.clone()),
            ("variables".to_owned(), Value::Object(variables).to_string()),
        ];
        let response = self
            .send(
                session,
                HttpRequest::post_form(Self::url(GRAPHQL_PATH), form),
            )
            .await?;
        parse::reels_page(&response)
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
            FeedSource::ForYou => State::ReelsStart,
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
            State::ReelsStart | State::Reels { .. } => {
                let (page, query) = match &state {
                    State::Reels { query, after } => {
                        self.more_reels(session, query.clone(), after).await?
                    }
                    _ => self.first_reels(session).await?,
                };
                let next = page.next.clone().map(|after| State::Reels { query, after });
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
                let next = page.next.clone().map(|max_id| State::User {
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
                let next = page.next.clone().map(|max_id| State::Tag {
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
