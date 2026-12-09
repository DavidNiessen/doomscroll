//! Instagram Reels.
//!
//! Instagram serves almost nothing to logged-out clients, so most sources
//! require signing in. Requests run through the hidden [`PageBridge`]
//! session so they carry the account's cookies and CSRF token exactly like
//! Instagram's own web client.
//!
//! The Reels tab loads through Instagram's GraphQL endpoint with a query
//! number that changes every few weeks. The page's own code says which one
//! is current (`discover.js`); the provider keeps the answer until a query
//! fails, then looks once more.
//!
//! [`PageBridge`]: doomscroll_core::transport::PageBridge

mod parse;

use std::sync::{Mutex, PoisonError};

use async_trait::async_trait;
use doomscroll_core::provider::{
    AuthRequirement, Cursor, LoginSpec, MediaPolicy, Page, Provider, ProviderDescriptor,
    SourceSupport,
};
use doomscroll_core::source::{FeedSource, SourceKind};
use doomscroll_core::transport::{BridgeRequest, BridgeTransport, HttpRequest, Session};
use doomscroll_core::{ProviderError, ProviderId};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use url::Url;

use self::parse::ReelsQuery;
pub use self::parse::{media_page, parse_media, reels_page};

const ORIGIN: &str = "https://www.instagram.com";
const PAGE_SIZE: &str = "12";
/// Where Instagram's web client sends its GraphQL queries.
const GRAPHQL_PATH: &str = "/graphql/query";
/// What the Reels tab tells Instagram it is.
const REELS_CONTAINER: &str = "clips_tab_desktop_page";
/// The Reels query's variables when the page did not describe them: those
/// of `PolarisClipsTabDesktopPaginationQuery`.
const REELS_ARGUMENTS: [&str; 5] = ["after", "before", "data", "first", "last"];
/// The in-page request preparation script (see `prepare.js`).
pub const PREPARE_SCRIPT: &str = include_str!("prepare.js");
/// The in-page lookup of the Reels query (see `discover.js`).
pub const DISCOVER_SCRIPT: &str = include_str!("discover.js");

/// Pagination state, serialized into the opaque [`Cursor`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "list", rename_all = "camelCase")]
enum State {
    /// The Reels tab. The query goes along so every page of one feed asks
    /// the same query.
    Reels {
        query: ReelsQuery,
        after: Option<String>,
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
    /// The Reels query last found on the page, until it fails.
    reels_query: Mutex<Option<ReelsQuery>>,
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
            reels_query: Mutex::new(None),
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

    /// The Reels query: the one found before, or else (or with `again`)
    /// the one the page's code names now.
    async fn reels_query(
        &self,
        session: &Session,
        again: bool,
    ) -> Result<ReelsQuery, ProviderError> {
        if !again && let Some(query) = self.cached_query() {
            return Ok(query);
        }
        let found = session.bridge()?.evaluate(DISCOVER_SCRIPT).await?;
        let query = parse::reels_query(&found);
        // (Computed first: tracing's macros shadow `Value` with their own.)
        let way = found.get("found").unwrap_or(&Value::Null).to_string();
        match &query {
            Ok(query) => tracing::info!(
                doc_id = %query.doc_id,
                name = %query.name,
                arguments = ?query.arguments,
                found = %way,
                "found Instagram's Reels query"
            ),
            Err(error) => tracing::warn!(%error, "Instagram's Reels query is not on its page"),
        }
        let query = query?;
        *self
            .reels_query
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(query.clone());
        Ok(query)
    }

    fn cached_query(&self) -> Option<ReelsQuery> {
        self.reels_query
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// One page of Reels. A query that fails (Instagram retired it or
    /// changed what it answers) is looked up once more and asked again.
    async fn reels(
        &self,
        session: &Session,
        query: ReelsQuery,
        after: Option<&str>,
    ) -> Result<(parse::MediaPage, ReelsQuery), ProviderError> {
        let error = match self.ask_reels(session, &query, after).await {
            Err(ProviderError::Parse { message }) => message,
            result => return result.map(|page| (page, query)),
        };
        tracing::warn!(
            doc_id = %query.doc_id,
            name = %query.name,
            %error,
            "Instagram's Reels query failed; looking for it again"
        );
        let fresh = self.reels_query(session, true).await?;
        if fresh == query {
            return Err(ProviderError::parse(error));
        }
        let page = self.ask_reels(session, &fresh, after).await?;
        Ok((page, fresh))
    }

    async fn ask_reels(
        &self,
        session: &Session,
        query: &ReelsQuery,
        after: Option<&str>,
    ) -> Result<parse::MediaPage, ProviderError> {
        let form = vec![
            ("doc_id".to_owned(), query.doc_id.clone()),
            ("fb_api_req_friendly_name".to_owned(), query.name.clone()),
            (
                "variables".to_owned(),
                reels_variables(query, after).to_string(),
            ),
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
            FeedSource::ForYou => State::Reels {
                query: self.reels_query(session, false).await?,
                after: None,
            },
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
            State::Reels { query, after } => {
                let (page, query) = self.reels(session, query.clone(), after.as_deref()).await?;
                // A query without an `after` variable cannot ask for more.
                let next = page
                    .next
                    .clone()
                    .filter(|_| accepts(&query, "after"))
                    .map(|after| State::Reels {
                        query,
                        after: Some(after),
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

/// Whether the query takes the variable `name`.
fn accepts(query: &ReelsQuery, name: &str) -> bool {
    query
        .arguments
        .as_ref()
        .map_or(REELS_ARGUMENTS.contains(&name), |names| {
            names.iter().any(|n| n == name)
        })
}

/// The Reels query's variables: the page size, the cursor and the Reels
/// tab's container, each only if the query takes it, and nothing for the
/// rest (going backwards).
fn reels_variables(query: &ReelsQuery, after: Option<&str>) -> Value {
    let names: Vec<&str> = query.arguments.as_ref().map_or_else(
        || REELS_ARGUMENTS.to_vec(),
        |names| names.iter().map(String::as_str).collect(),
    );
    let page_size: u32 = PAGE_SIZE.parse().expect("static page size");
    let variables: Map<String, Value> = names
        .into_iter()
        .map(|name| {
            let value = match name {
                "after" => after.map_or(Value::Null, Value::from),
                "first" | "count" => json!(page_size),
                "data" => json!({ "container_module": REELS_CONTAINER }),
                _ => Value::Null,
            };
            (name.to_owned(), value)
        })
        .collect();
    Value::Object(variables)
}
