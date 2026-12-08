//! Pure parsers for YouTube InnerTube responses.
//!
//! YouTube nests the same renderers at different depths depending on the
//! page, so these parsers search for renderers by name instead of following
//! fixed paths. That keeps them working across most layout shuffles.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::util::{find_all, find_first, parse_count, parse_relative_time, str_at};

/// What we know about a Short before fetching its details.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stub {
    pub video_id: String,
    /// Opaque `params` that make the item request return richer data.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub views: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
}

impl Stub {
    pub fn new(video_id: impl Into<String>) -> Self {
        Self {
            video_id: video_id.into(),
            params: None,
            title: None,
            views: None,
            thumbnail: None,
        }
    }
}

/// Details from the Shorts player overlay of one item.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Details {
    pub title: Option<String>,
    pub channel_handle: Option<String>,
    pub channel_id: Option<String>,
    pub avatar: Option<String>,
    pub likes: Option<u64>,
    pub comments: Option<u64>,
    pub created_at: Option<i64>,
}

/// Valid YouTube video ids are 11 URL-safe base64 characters.
pub fn is_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn stub_from_reel_endpoint(endpoint: &Value) -> Option<Stub> {
    let video_id = endpoint.get("videoId")?.as_str()?;
    if !is_video_id(video_id) {
        return None;
    }
    Some(Stub {
        video_id: video_id.to_owned(),
        params: endpoint
            .get("params")
            .and_then(Value::as_str)
            .map(str::to_owned),
        title: None,
        views: None,
        thumbnail: endpoint
            .pointer("/thumbnail/thumbnails/0/url")
            .and_then(Value::as_str)
            .map(str::to_owned),
    })
}

/// The first Short and the sequence token from a seedless `reel_item_watch`.
pub fn seedless_start(response: &Value) -> (Option<Stub>, Option<String>) {
    let first = response
        .pointer("/replacementEndpoint/reelWatchEndpoint")
        .and_then(stub_from_reel_endpoint);
    let token = response
        .get("sequenceContinuation")
        .and_then(Value::as_str)
        .map(str::to_owned);
    (first, token)
}

/// Entries and next token of a `reel_watch_sequence` response.
pub fn sequence(response: &Value) -> (Vec<Stub>, Option<String>) {
    let stubs = response
        .get("entries")
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .filter_map(|e| e.pointer("/command/reelWatchEndpoint"))
                .filter_map(stub_from_reel_endpoint)
                .collect()
        })
        .unwrap_or_default();
    let token = response
        .pointer("/continuationEndpoint/continuationCommand/token")
        .and_then(Value::as_str)
        .map(str::to_owned);
    (stubs, token)
}

/// Shorts and next token from a browse (channel/hashtag) or search response.
///
/// YouTube currently serves two layouts, sometimes for the same endpoint:
/// `shortsLockupViewModel` grids and classic `videoRenderer` lists in which
/// Shorts are recognizable by their `reelWatchEndpoint`. Both are collected
/// in document order; regular (long) videos are skipped.
pub fn lockups(response: &Value) -> (Vec<Stub>, Option<String>) {
    let mut stubs: Vec<Stub> = Vec::new();
    collect_shorts(response, &mut stubs);

    // The continuation that loads more of the grid sits in a trailing
    // `continuationItemRenderer`; shelves have their own, which we skip.
    let token = find_all(response, "continuationItemRenderer")
        .into_iter()
        .rev()
        .find_map(|renderer| {
            renderer
                .pointer("/continuationEndpoint/continuationCommand/token")
                .and_then(Value::as_str)
        })
        .map(str::to_owned);
    (stubs, token)
}

fn collect_shorts(value: &Value, out: &mut Vec<Stub>) {
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                let stub = match key.as_str() {
                    "shortsLockupViewModel" => lockup_stub(child),
                    "videoRenderer" | "reelItemRenderer" => renderer_stub(child),
                    _ => {
                        collect_shorts(child, out);
                        continue;
                    }
                };
                if let Some(stub) = stub
                    && !out.iter().any(|s| s.video_id == stub.video_id)
                {
                    out.push(stub);
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|v| collect_shorts(v, out)),
        _ => {}
    }
}

fn lockup_stub(lockup: &Value) -> Option<Stub> {
    let endpoint = find_first(lockup, "reelWatchEndpoint")?;
    let mut stub = stub_from_reel_endpoint(endpoint)?;
    let overlay = lockup.get("overlayMetadata");
    stub.title = overlay
        .and_then(|o| str_at(o, &["primaryText", "content"]))
        .map(str::to_owned)
        .or_else(|| {
            // "Title, 6.8 million views - play Short"
            lockup
                .get("accessibilityText")
                .and_then(Value::as_str)
                .and_then(|t| t.rsplit_once(", ").map(|(title, _)| title.to_owned()))
        });
    stub.views = overlay
        .and_then(|o| {
            str_at(o, &["secondaryText", "content"]).or_else(|| {
                o.pointer("/secondRow/metadataParts/0/text/content")
                    .and_then(Value::as_str)
            })
        })
        .and_then(parse_count);
    stub.thumbnail = lockup
        .pointer("/thumbnailViewModel/thumbnailViewModel/image/sources/0/url")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or(stub.thumbnail);
    Some(stub)
}

/// A classic `videoRenderer`, if it is a Short.
fn renderer_stub(renderer: &Value) -> Option<Stub> {
    let endpoint = renderer.pointer("/navigationEndpoint/reelWatchEndpoint")?;
    let mut stub = stub_from_reel_endpoint(endpoint)?;
    stub.title = renderer
        .pointer("/title/runs")
        .and_then(Value::as_array)
        .map(|runs| {
            runs.iter()
                .filter_map(|r| r.get("text").and_then(Value::as_str))
                .collect::<String>()
        })
        .or_else(|| str_at(renderer, &["headline", "simpleText"]).map(str::to_owned))
        .filter(|t| !t.is_empty());
    stub.views = str_at(renderer, &["viewCountText", "simpleText"]).and_then(parse_count);
    Some(stub)
}

/// The browse endpoint `resolve_url` points to.
pub fn resolved_browse(response: &Value) -> Option<(String, Option<String>)> {
    let endpoint = response.pointer("/endpoint/browseEndpoint")?;
    let browse_id = endpoint.get("browseId")?.as_str()?.to_owned();
    let params = endpoint
        .get("params")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Some((browse_id, params))
}

/// Details from the Shorts overlay of a `reel_item_watch` response.
pub fn details(response: &Value, now_ms: i64) -> Details {
    let Some(overlay) = response.get("overlay") else {
        return Details::default();
    };
    let channel = find_first(overlay, "reelChannelBarViewModel");
    let channel_handle = channel
        .and_then(|c| str_at(c, &["channelName", "content"]))
        .map(|h| h.trim_start_matches('@').to_owned())
        .filter(|h| !h.is_empty());
    let channel_id = channel
        .and_then(|c| find_first(c, "browseId"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let avatar = channel
        .and_then(|c| find_first(c, "avatarViewModel"))
        .and_then(|a| a.pointer("/image/sources/0/url"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let title = find_first(overlay, "shortsVideoTitleViewModel")
        .and_then(|t| str_at(t, &["text", "content"]))
        .map(str::to_owned);
    let likes = find_first(overlay, "likeButtonViewModel")
        .and_then(|b| find_first(b, "defaultButtonViewModel"))
        .and_then(|b| str_at(b, &["buttonViewModel", "title"]))
        .and_then(parse_count);
    let comments = find_all(overlay, "buttonViewModel")
        .into_iter()
        .find(|b| b.get("iconName").and_then(Value::as_str) == Some("SHORTS_COMMENT"))
        .and_then(|b| {
            // The accessibility text carries the exact number.
            b.get("accessibilityText")
                .and_then(Value::as_str)
                .and_then(parse_count)
                .or_else(|| b.get("title").and_then(Value::as_str).and_then(parse_count))
        });
    let created_at = find_first(overlay, "timestampText")
        .and_then(|t| t.get("simpleText"))
        .and_then(Value::as_str)
        .and_then(|t| parse_relative_time(t, now_ms));
    Details {
        title,
        channel_handle,
        channel_id,
        avatar,
        likes,
        comments,
        created_at,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_video_ids() {
        assert!(is_video_id("dQw4w9WgXcQ"));
        assert!(is_video_id("-MwjPzhjMRs"));
        assert!(!is_video_id("short"));
        assert!(!is_video_id("abc/def?ghi"));
    }
}
