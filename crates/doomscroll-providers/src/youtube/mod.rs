//! YouTube Shorts.
//!
//! Feeds come from YouTube's InnerTube web API over plain HTTP. Playback uses
//! the official embeddable player (driven by Doomscroll's own controls),
//! because YouTube's stream URLs are protected and not meant for third-party
//! players.

mod parse;

use async_trait::async_trait;
use doomscroll_core::model::{Author, FeedItem, Image, Media, Stats};
use doomscroll_core::provider::{
    AuthRequirement, Cursor, LoginSpec, MediaPolicy, Page, Provider, ProviderDescriptor,
    SourceSupport,
};
use doomscroll_core::source::{FeedSource, SourceKind};
use doomscroll_core::transport::{HttpRequest, Session};
use doomscroll_core::{ItemKey, ProviderError, ProviderId, now_ms};
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use url::Url;

pub use self::parse::{Details, Stub};

const ORIGIN: &str = "https://www.youtube.com";
const CLIENT_NAME: &str = "WEB";
const CLIENT_NAME_ID: &str = "1";
/// The web client version sent with requests. YouTube accepts old versions
/// for a long time; bump it occasionally to stay current.
const CLIENT_VERSION: &str = "2.20261201.01.00";
/// `params` asking `reel_item_watch` for a recommendation sequence.
const SEEDLESS_PARAMS: &str = "CA8%3D";
/// Search filter: type = Shorts.
const SEARCH_SHORTS_PARAMS: &str = "EgIQCQ%3D%3D";
/// Items returned per page (each needs one details request).
const PAGE_SIZE: usize = 8;
/// Parallel details requests.
const DETAILS_CONCURRENCY: usize = 6;

/// Which endpoint continues a feed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum Endpoint {
    Sequence,
    Browse,
    Search,
}

/// Pagination state, serialized into the opaque [`Cursor`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct State {
    /// Fetched but not yet returned items.
    pending: Vec<Stub>,
    /// How to fetch more once `pending` runs out.
    next: Option<(Endpoint, String)>,
}

/// The YouTube Shorts provider.
#[derive(Debug)]
pub struct YouTube {
    descriptor: ProviderDescriptor,
}

impl Default for YouTube {
    fn default() -> Self {
        Self::new()
    }
}

impl YouTube {
    pub fn new() -> Self {
        Self {
            descriptor: ProviderDescriptor {
                id: ProviderId::YouTube,
                name: "YouTube Shorts".into(),
                origin: ORIGIN.into(),
                sources: vec![
                    SourceSupport::new(SourceKind::ForYou, AuthRequirement::Optional),
                    SourceSupport::new(SourceKind::Creator, AuthRequirement::None),
                    SourceSupport::new(SourceKind::Hashtag, AuthRequirement::None),
                    SourceSupport::new(SourceKind::Search, AuthRequirement::None),
                ],
                login: LoginSpec {
                    url: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F".into(),
                    cookie_url: ORIGIN.into(),
                    session_cookies: vec!["SAPISID".into()],
                },
                requires_bridge: false,
                media: MediaPolicy {
                    allowed_hosts: vec![
                        "ytimg.com".into(),
                        "ggpht.com".into(),
                        "googleusercontent.com".into(),
                    ],
                    referer: None,
                    send_cookies: false,
                },
            },
        }
    }

    fn endpoint(path: &str) -> Url {
        Url::parse(&format!("{ORIGIN}/youtubei/v1/{path}?prettyPrint=false"))
            .expect("static URL is valid")
    }

    /// Sends an InnerTube request, signed for the account if logged in.
    async fn call(
        &self,
        session: &Session,
        path: &str,
        mut body: Value,
    ) -> Result<Value, ProviderError> {
        body["context"] = json!({
            "client": {
                "clientName": CLIENT_NAME,
                "clientVersion": CLIENT_VERSION,
                "hl": session.locale.language,
                "gl": session.locale.region,
            }
        });
        let mut request = HttpRequest::post_json(Self::endpoint(path), body)
            .header("x-youtube-client-name", CLIENT_NAME_ID)
            .header("x-youtube-client-version", CLIENT_VERSION)
            .header("origin", ORIGIN)
            .header("referer", format!("{ORIGIN}/shorts"));
        if let Some(authorization) = sapisid_authorization(session, now_ms() / 1000) {
            request = request
                .header("authorization", authorization)
                .header("x-origin", ORIGIN)
                .header("x-goog-authuser", "0");
        }
        let response = session.http.execute(request).await?.error_for_status()?;
        let value: Value = response.json()?;
        if let Some(error) = value.get("error") {
            let message = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("unknown error");
            return Err(ProviderError::parse(format!(
                "YouTube API error: {message}"
            )));
        }
        Ok(value)
    }

    /// Fetches stubs for the first page of `source`.
    async fn start(
        &self,
        session: &Session,
        source: &FeedSource,
    ) -> Result<(Vec<Stub>, Option<(Endpoint, String)>), ProviderError> {
        match source {
            FeedSource::ForYou => {
                let start = self
                    .call(
                        session,
                        "reel/reel_item_watch",
                        json!({
                            "params": SEEDLESS_PARAMS,
                            "inputType": "REEL_WATCH_INPUT_TYPE_SEEDLESS",
                            "disablePlayerResponse": true,
                        }),
                    )
                    .await?;
                let (first, token) = parse::seedless_start(&start);
                let token = token.ok_or_else(|| {
                    ProviderError::parse("missing sequence token in Shorts response")
                })?;
                let (mut stubs, next) = self.sequence(session, &token).await?;
                if let Some(first) = first {
                    stubs.insert(0, first);
                }
                Ok((stubs, next))
            }
            FeedSource::Creator { handle } => {
                let handle = handle.trim_start_matches('@');
                self.browse_url(session, &format!("{ORIGIN}/@{handle}/shorts"), handle)
                    .await
            }
            FeedSource::Hashtag { tag } => {
                let tag = tag.trim_start_matches('#');
                self.browse_url(session, &format!("{ORIGIN}/hashtag/{tag}/shorts"), tag)
                    .await
            }
            FeedSource::Search { query } => {
                let response = self
                    .call(
                        session,
                        "search",
                        json!({ "query": query, "params": SEARCH_SHORTS_PARAMS }),
                    )
                    .await?;
                let (stubs, token) = parse::lockups(&response);
                Ok((stubs, token.map(|t| (Endpoint::Search, t))))
            }
            FeedSource::Following => Err(ProviderError::Unsupported {
                source_kind: SourceKind::Following,
            }),
        }
    }

    async fn sequence(
        &self,
        session: &Session,
        token: &str,
    ) -> Result<(Vec<Stub>, Option<(Endpoint, String)>), ProviderError> {
        let response = self
            .call(
                session,
                "reel/reel_watch_sequence",
                json!({ "sequenceParams": token }),
            )
            .await?;
        let (stubs, next) = parse::sequence(&response);
        Ok((stubs, next.map(|t| (Endpoint::Sequence, t))))
    }

    async fn browse_url(
        &self,
        session: &Session,
        url: &str,
        what: &str,
    ) -> Result<(Vec<Stub>, Option<(Endpoint, String)>), ProviderError> {
        let resolved = self
            .call(session, "navigation/resolve_url", json!({ "url": url }))
            .await
            .map_err(|e| match e {
                ProviderError::Http { status: 404 } => ProviderError::NotFound {
                    what: what.to_owned(),
                },
                other => other,
            })?;
        let (browse_id, params) =
            parse::resolved_browse(&resolved).ok_or_else(|| ProviderError::NotFound {
                what: what.to_owned(),
            })?;
        let mut body = json!({ "browseId": browse_id });
        if let Some(params) = params {
            body["params"] = Value::String(params);
        }
        let response = self.call(session, "browse", body).await?;
        let (stubs, token) = parse::lockups(&response);
        Ok((stubs, token.map(|t| (Endpoint::Browse, t))))
    }

    async fn continue_from(
        &self,
        session: &Session,
        endpoint: Endpoint,
        token: &str,
    ) -> Result<(Vec<Stub>, Option<(Endpoint, String)>), ProviderError> {
        match endpoint {
            Endpoint::Sequence => self.sequence(session, token).await,
            Endpoint::Browse | Endpoint::Search => {
                let path = if endpoint == Endpoint::Browse {
                    "browse"
                } else {
                    "search"
                };
                let response = self
                    .call(session, path, json!({ "continuation": token }))
                    .await?;
                let (stubs, next) = parse::lockups(&response);
                Ok((stubs, next.map(|t| (endpoint, t))))
            }
        }
    }

    /// Loads the overlay details of one Short. Failures degrade gracefully
    /// to the information already known from the stub.
    async fn details(&self, session: &Session, stub: &Stub) -> Details {
        let mut body = json!({
            "playerRequest": { "videoId": stub.video_id },
            "disablePlayerResponse": true,
        });
        if let Some(params) = &stub.params {
            body["params"] = Value::String(params.clone());
        }
        match self.call(session, "reel/reel_item_watch", body).await {
            Ok(response) => parse::details(&response, now_ms()),
            Err(error) => {
                tracing::debug!(video = %stub.video_id, %error, "could not load Short details");
                Details::default()
            }
        }
    }
}

/// Builds the `SAPISIDHASH` authorization YouTube expects from signed-in
/// web clients: `SAPISIDHASH <ts>_<sha1("<ts> <SAPISID> <origin>")>`.
fn sapisid_authorization(session: &Session, timestamp_secs: i64) -> Option<String> {
    let origin = Url::parse(ORIGIN).ok()?;
    let sapisid = session
        .http
        .cookie(&origin, "SAPISID")
        .or_else(|| session.http.cookie(&origin, "__Secure-3PAPISID"))?;
    let digest = Sha1::digest(format!("{timestamp_secs} {sapisid} {ORIGIN}"));
    Some(format!(
        "SAPISIDHASH {timestamp_secs}_{}",
        hex::encode(digest)
    ))
}

/// Combines a stub and its details into a [`FeedItem`].
pub fn to_item(stub: Stub, details: Details) -> FeedItem {
    let title = details.title.or(stub.title).unwrap_or_default();
    let handle = details.channel_handle.unwrap_or_default();
    let thumbnail = stub
        .thumbnail
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{}/oar2.jpg", stub.video_id));
    FeedItem {
        key: ItemKey::new(ProviderId::YouTube, &stub.video_id),
        provider: ProviderId::YouTube,
        permalink: format!("{ORIGIN}/shorts/{}", stub.video_id),
        author: Author {
            id: details.channel_id.unwrap_or_else(|| handle.clone()),
            display_name: handle.clone(),
            handle,
            avatar: details.avatar.map(Image::new),
            verified: false,
        },
        hashtags: crate::util::extract_hashtags(&title),
        caption: title,
        music: None,
        stats: Stats {
            views: stub.views,
            likes: details.likes,
            comments: details.comments,
            shares: None,
        },
        created_at: details.created_at,
        duration_ms: None,
        media: Media::Embed {
            video_id: stub.video_id.clone(),
        },
        thumbnail: Some(Image::new(thumbnail)),
        aspect_ratio: Some(9.0 / 16.0),
        sponsored: false,
        id: stub.video_id,
    }
}

#[async_trait]
impl Provider for YouTube {
    fn descriptor(&self) -> &ProviderDescriptor {
        &self.descriptor
    }

    async fn fetch_page(
        &self,
        session: &Session,
        source: &FeedSource,
        cursor: Option<&Cursor>,
    ) -> Result<Page, ProviderError> {
        let mut state = if let Some(cursor) = cursor {
            cursor.decode::<State>()?
        } else {
            let (pending, next) = self.start(session, source).await?;
            State { pending, next }
        };

        if state.pending.is_empty() {
            let Some((endpoint, token)) = state.next.take() else {
                return Ok(Page::end());
            };
            let (pending, next) = self.continue_from(session, endpoint, &token).await?;
            state = State { pending, next };
        }

        let take = state.pending.len().min(PAGE_SIZE);
        let batch: Vec<Stub> = state.pending.drain(..take).collect();
        let items = futures::stream::iter(batch)
            .map(|stub| async move {
                let details = self.details(session, &stub).await;
                to_item(stub, details)
            })
            .buffered(DETAILS_CONCURRENCY)
            .collect::<Vec<_>>()
            .await;

        let next =
            (!state.pending.is_empty() || state.next.is_some()).then(|| Cursor::encode(&state));
        Ok(Page { items, next })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use doomscroll_core::testing::{StaticHttp, guest_session};

    use super::*;

    #[test]
    fn signs_requests_for_signed_in_sessions() {
        let http = StaticHttp::default().with_cookie("SAPISID", "abc/def");
        let session = guest_session(Arc::new(http));
        let header = sapisid_authorization(&session, 1_700_000_000).unwrap();
        let expected = hex::encode(Sha1::digest("1700000000 abc/def https://www.youtube.com"));
        assert_eq!(header, format!("SAPISIDHASH 1700000000_{expected}"));

        let anonymous = guest_session(Arc::new(StaticHttp::default()));
        assert_eq!(sapisid_authorization(&anonymous, 1), None);
    }
}
