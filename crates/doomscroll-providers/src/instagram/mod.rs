//! Instagram Reels.
//!
//! Instagram serves almost nothing to logged-out clients, so most sources
//! require signing in. Requests run through the hidden [`PageBridge`]
//! session so they carry the account's cookies and CSRF token exactly like
//! Instagram's own web client.
//!
//! Every feed loads the way Instagram's web client loads the page it comes
//! from: through a GraphQL query that Instagram names by a number, which
//! changes every few weeks, and asks with variables of its own. Neither is
//! kept here; Instagram is asked for both each time a feed starts, and every
//! page of the feed is asked with the same query, its variables and a cursor.
//!
//! - The Reels tab: its page (`/reels/`) names the query it starts with and
//!   comes with the query's first answer, so the first reels and the query
//!   are read from that page.
//! - A creator and a hashtag: their pages (the profile, the hashtag's
//!   search) name no query in their documents. The hidden page's own client
//!   is asked instead (see `queries.js`): it says which queries the page
//!   starts with, as it does when a link to the page is clicked. A creator's
//!   videos come from the posts of their profile, a hashtag's from the
//!   search Instagram shows for it; posts without a video are left out.
//!
//! [`PageBridge`]: doomscroll_core::transport::PageBridge

mod parse;

use async_trait::async_trait;
use doomscroll_core::model::Media;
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

use self::parse::{MediaPage, PageQuery, ReelsDocument, Wanted};
pub use self::parse::{parse_media, query_page, reels_document, route};

const ORIGIN: &str = "https://www.instagram.com";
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
/// Asks the page's own client which queries a page starts with (see
/// `queries.js`).
pub const QUERIES_SCRIPT: &str = include_str!("queries.js");
/// The query of a profile that lists its posts.
const PROFILE_POSTS: Wanted = Wanted {
    keys: &["contentQuery"],
    words: &["ProfilePosts"],
};
/// The query of a search that lists what it found.
const SEARCH_RESULTS: Wanted = Wanted {
    keys: &["keywordSearchExplorePageQueryReference"],
    words: &["KeywordSearch"],
};
/// How many pages in a row may hold no video before a page is handed on
/// empty: a creator's posts and a search mix photos with videos.
const PAGES_WITHOUT_VIDEO: usize = 3;

/// Pagination state, serialized into the opaque [`Cursor`]: the query the
/// feed's pages are asked with, so every page of one feed asks the same
/// query, and where the next page starts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Position {
    query: PageQuery,
    after: String,
}

/// Where a feed's posts come from.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Listing {
    /// The Reels tab.
    Reels,
    /// One of Instagram's pages with posts on it.
    Posts(PostsPage),
}

/// One of Instagram's pages whose videos make a feed.
#[derive(Debug, Clone, PartialEq, Eq)]
struct PostsPage {
    /// The page's address on instagram.com.
    path: String,
    /// What the page shows, for messages and errors.
    what: &'static str,
    /// Which of the page's queries lists its posts.
    wanted: Wanted,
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

    /// The query that lists the posts of `page`, as the client in the hidden
    /// page names it.
    async fn posts_query(
        &self,
        session: &Session,
        page: &PostsPage,
    ) -> Result<PageQuery, ProviderError> {
        // The script is the source of one function; the page's address goes
        // in as JSON, so nothing in it can end up as code.
        let function = format!(
            "async () => (\n{QUERIES_SCRIPT}\n)({})",
            Value::from(page.path.as_str())
        );
        let route = parse::route(&session.bridge()?.evaluate(&function).await?)?;
        let what = page.what;
        if matches!(session.identity, SessionIdentity::Account(_)) && !route.signed_in {
            // The hidden page is the one Instagram shows a visitor: the
            // account's session is over.
            return Err(ProviderError::SessionExpired);
        }
        if route.missing {
            return Err(ProviderError::NotFound { what: what.into() });
        }
        let found = match &route.problem {
            Some(problem) => Err(format!(
                "Instagram's client did not say what a {what}'s page asks: {problem}"
            )),
            None => route.query(page.wanted).cloned().ok_or_else(|| {
                format!(
                    "Instagram's client names no query for a {what}'s posts (its page asks {})",
                    route.names()
                )
            }),
        };
        match found {
            Ok(query) => {
                // Names only; the variables' values (whose page it is) stay
                // out of the log.
                let variables: Vec<&str> = query.variables.keys().map(String::as_str).collect();
                tracing::info!(
                    page = what,
                    entry_point = route.entry_point.as_deref().unwrap_or("unknown"),
                    doc_id = %query.doc_id,
                    name = %query.name,
                    ?variables,
                    "read the queries of one of Instagram's pages"
                );
                Ok(query)
            }
            Err(error) => {
                tracing::warn!(
                    page = what,
                    entry_point = route.entry_point.as_deref().unwrap_or("unknown"),
                    %error,
                    "could not read the queries of one of Instagram's pages"
                );
                Err(ProviderError::parse(error))
            }
        }
    }

    /// The first posts of a feed and the query its pages are asked with.
    async fn first(
        &self,
        session: &Session,
        listing: &Listing,
    ) -> Result<(MediaPage, PageQuery), ProviderError> {
        match listing {
            Listing::Reels => {
                // The reels the Reels page came with, or else the answer to
                // its query.
                let document = self.reels_document(session).await?;
                let page = match document.first {
                    Some(page) => page,
                    None => self.ask(session, &document.query, None).await?,
                };
                Ok((page, document.query))
            }
            Listing::Posts(page) => {
                let query = self.posts_query(session, page).await?;
                let posts = self.ask(session, &query, None).await?;
                Ok((posts, query))
            }
        }
    }

    /// The posts after `after`. A query that fails (Instagram retired it or
    /// changed what it answers) is asked for once more, where the feed's
    /// first page got it, and the page is asked again with the new one.
    async fn more(
        &self,
        session: &Session,
        listing: &Listing,
        query: PageQuery,
        after: &str,
    ) -> Result<(MediaPage, PageQuery), ProviderError> {
        let error = match self.ask(session, &query, Some(after)).await {
            Err(ProviderError::Parse { message }) => message,
            result => return result.map(|page| (page, query)),
        };
        tracing::warn!(
            doc_id = %query.doc_id,
            name = %query.name,
            %error,
            "Instagram's query failed; asking which query its page uses now"
        );
        let fresh = match listing {
            Listing::Reels => self.reels_document(session).await?.query,
            Listing::Posts(page) => self.posts_query(session, page).await?,
        };
        if fresh == query {
            return Err(ProviderError::parse(error));
        }
        let page = self.ask(session, &fresh, Some(after)).await?;
        Ok((page, fresh))
    }

    /// Asks a query the way its page does, from `after` on.
    async fn ask(
        &self,
        session: &Session,
        query: &PageQuery,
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
        parse::query_page(&response)
    }

    fn url(path: &str) -> Url {
        Url::parse(&format!("{ORIGIN}{path}")).expect("static URL is valid")
    }

    /// The address of the page with these path segments, each encoded as an
    /// address needs it.
    fn path(segments: &[&str]) -> String {
        let mut url = Url::parse(ORIGIN).expect("static URL is valid");
        url.path_segments_mut()
            .expect("an https URL has path segments")
            .pop_if_empty()
            .extend(segments)
            // Instagram's addresses end with a slash.
            .push("");
        url.path().to_owned()
    }

    fn listing(source: &FeedSource) -> Result<Listing, ProviderError> {
        Ok(match source {
            FeedSource::ForYou => Listing::Reels,
            FeedSource::Creator { handle } => Listing::Posts(PostsPage {
                path: Self::path(&[handle.trim_start_matches('@')]),
                what: "creator",
                wanted: PROFILE_POSTS,
            }),
            // Instagram shows a hashtag as a search for it, and moves this
            // address there.
            FeedSource::Hashtag { tag } => Listing::Posts(PostsPage {
                path: Self::path(&["explore", "tags", tag.trim_start_matches('#')]),
                what: "hashtag",
                wanted: SEARCH_RESULTS,
            }),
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
        let listing = Self::listing(source)?;
        // The Reels tab holds reels only; a profile and a search hold
        // photos too.
        let videos_only = listing != Listing::Reels;
        let mut position: Option<Position> = cursor.map(Cursor::decode).transpose()?;
        let mut without_video = 0;
        loop {
            let (mut page, query) = match position.take() {
                None => self.first(session, &listing).await?,
                Some(Position { query, after }) => {
                    self.more(session, &listing, query, &after).await?
                }
            };
            if videos_only {
                page.items
                    .retain(|item| matches!(item.media, Media::Video { .. }));
            }
            let next = page.next.map(|after| Position { query, after });
            match next {
                // A page of photos: go on to the next one, a few times.
                Some(next) if page.items.is_empty() && without_video < PAGES_WITHOUT_VIDEO => {
                    without_video += 1;
                    position = Some(next);
                }
                next => {
                    return Ok(Page {
                        items: page.items,
                        next: next.map(|position| Cursor::encode(&position)),
                    });
                }
            }
        }
    }
}
