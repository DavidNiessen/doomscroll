//! Pure parsers for what Instagram's pages and GraphQL queries answer.

use std::cmp::Reverse;

use doomscroll_core::model::{
    Author, FeedItem, Image, Media, MediaUrl, Music, Stats, VideoVariant,
};
use doomscroll_core::{ItemKey, ProviderError, ProviderId};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::util::{aspect_ratio, extract_hashtags, find_first, round_to_u64, u64_of};

/// Checks Instagram's `status` / `message` envelope.
pub fn check_status(response: &Value) -> Result<(), ProviderError> {
    let status = response.get("status").and_then(Value::as_str);
    if status.is_none_or(|s| s == "ok") {
        return Ok(());
    }
    let message = response
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or_default();
    Err(match message {
        "login_required" => ProviderError::SessionExpired,
        "checkpoint_required" | "challenge_required" => ProviderError::Challenge {
            message: "Instagram asks you to confirm your account in the browser".into(),
        },
        m if m.contains("wait a few minutes") => ProviderError::RateLimited {
            retry_after_secs: Some(300),
        },
        m => ProviderError::parse(format!("Instagram error: {m}")),
    })
}

/// What Instagram said when it did not accept a request, for the log:
/// its `message` (and `feedback_title`, if any), or the start of a reply
/// that is not JSON. `None` for a successful answer.
///
/// Only Instagram's own error text is kept; error replies carry no
/// cookies or tokens.
pub fn failure(status: u16, body: &str) -> Option<String> {
    let json: Option<Value> = serde_json::from_str(body).ok();
    let failed_envelope = json
        .as_ref()
        .and_then(|json| json.get("status"))
        .and_then(Value::as_str)
        .is_some_and(|status| status != "ok");
    if (200..300).contains(&status) && !failed_envelope {
        return None;
    }
    if let Some(json) = &json {
        let said: Vec<&str> = ["message", "feedback_title", "feedback_message"]
            .iter()
            .filter_map(|key| str_of(json, key))
            .collect();
        if !said.is_empty() {
            return Some(said.join(" / "));
        }
    }
    let trimmed = body.trim_start();
    Some(if trimmed.is_empty() {
        "an empty reply".to_owned()
    } else if trimmed.starts_with('<') {
        // The title says which page it is (a login page, an error page)
        // without anything from the body.
        html_title(trimmed).map_or_else(
            || "an HTML page".to_owned(),
            |title| format!("an HTML page titled {title:?}"),
        )
    } else {
        trimmed.chars().take(160).collect()
    })
}

/// Whether Instagram answered with its "Page Not Found" page: the endpoint
/// is gone, whatever status came with it (it has been a 429).
pub fn is_missing_page(status: u16, body: &str) -> bool {
    let body = body.trim_start();
    body.starts_with('<')
        && (status == 404
            || html_title(body)
                .is_some_and(|title| title.to_ascii_lowercase().contains("page not found")))
}

/// The text of an HTML page's `<title>`, shortened, with the few entities
/// Instagram uses in titles decoded.
fn html_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let start = open + lower[open..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let title = html[start..end]
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace("&bull;", "•")
        .replace("&#039;", "'")
        .replace("&quot;", "\"")
        .replace("&amp;", "&");
    (!title.is_empty()).then(|| title.chars().take(80).collect())
}

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

fn u32_of(value: Option<&Value>) -> Option<u32> {
    u64_of(value).and_then(|v| u32::try_from(v).ok())
}

fn image_candidates(media: &Value) -> Vec<Image> {
    media
        .pointer("/image_versions2/candidates")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|c| {
            Some(Image {
                url: MediaUrl::new(str_of(c, "url")?),
                width: u32_of(c.get("width")),
                height: u32_of(c.get("height")),
            })
        })
        .collect()
}

/// The largest image of a media object.
fn best_image(media: &Value) -> Option<Image> {
    image_candidates(media)
        .into_iter()
        .max_by_key(|i| i.width.unwrap_or(0))
}

fn video_variants(media: &Value) -> Vec<VideoVariant> {
    let mut variants: Vec<VideoVariant> = media
        .get("video_versions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| {
            Some(VideoVariant {
                url: MediaUrl::new(str_of(v, "url")?),
                width: u32_of(v.get("width")),
                height: u32_of(v.get("height")),
                bitrate: u32_of(v.get("bandwidth")),
                codec: Some("h264".into()),
            })
        })
        .collect();
    variants.sort_by_key(|v| Reverse(v.width));
    variants.dedup_by(|a, b| a.url == b.url);
    variants
}

fn music(media: &Value) -> Option<Music> {
    let clips = media.get("clips_metadata")?;
    if let Some(info) = clips.pointer("/music_info/music_asset_info") {
        return Some(Music {
            title: str_of(info, "title")?.to_owned(),
            artist: str_of(info, "display_artist")
                .unwrap_or_default()
                .to_owned(),
        });
    }
    let original = clips.get("original_sound_info")?;
    Some(Music {
        title: str_of(original, "original_audio_title")?.to_owned(),
        artist: original
            .pointer("/ig_artist/username")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
    })
}

/// A numeric id that Instagram sends either as a number or a string.
fn id_of(value: &Value, key: &str) -> Option<String> {
    str_of(value, key).map(str::to_owned).or_else(|| {
        value
            .get(key)
            .and_then(Value::as_u64)
            .map(|n| n.to_string())
    })
}

fn author(user: &Value) -> Author {
    let handle = str_of(user, "username").unwrap_or_default().to_owned();
    Author {
        id: id_of(user, "pk").unwrap_or_else(|| handle.clone()),
        display_name: str_of(user, "full_name").unwrap_or(&handle).to_owned(),
        avatar: str_of(user, "profile_pic_url").map(Image::new),
        verified: user
            .get("is_verified")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        handle,
    }
}

fn content(media: &Value, id: &str) -> Result<Media, ProviderError> {
    let content = if let Some(carousel) = media.get("carousel_media").and_then(Value::as_array) {
        // Prefer the first video of a mixed carousel; otherwise show photos.
        carousel
            .iter()
            .map(video_variants)
            .find(|v| !v.is_empty())
            .map_or_else(
                || Media::Images {
                    images: carousel.iter().filter_map(best_image).collect(),
                    audio: None,
                },
                |variants| Media::Video { variants },
            )
    } else {
        let variants = video_variants(media);
        if variants.is_empty() {
            Media::Images {
                images: best_image(media).into_iter().collect(),
                audio: None,
            }
        } else {
            Media::Video { variants }
        }
    };
    if matches!(&content, Media::Images { images, .. } if images.is_empty()) {
        return Err(ProviderError::parse(format!(
            "Instagram media {id} has no content"
        )));
    }
    Ok(content)
}

fn stats(media: &Value) -> Stats {
    let count = |key: &str| u64_of(media.get(key));
    Stats {
        views: count("ig_play_count")
            .or_else(|| count("play_count"))
            .or_else(|| count("view_count")),
        likes: count("like_count"),
        comments: count("comment_count"),
        shares: count("reshare_count"),
    }
}

/// Parses one Instagram media object, as Instagram's GraphQL queries return
/// them.
pub fn parse_media(media: &Value) -> Result<FeedItem, ProviderError> {
    let id = id_of(media, "pk")
        .or_else(|| str_of(media, "id").map(|id| id.split('_').next().unwrap_or(id).to_owned()))
        .ok_or_else(|| ProviderError::parse("Instagram media without id"))?;
    let code = str_of(media, "code").unwrap_or(&id).to_owned();
    let caption = media
        .get("caption")
        .and_then(|c| str_of(c, "text"))
        .unwrap_or_default()
        .to_owned();

    Ok(FeedItem {
        key: ItemKey::new(ProviderId::Instagram, &id),
        provider: ProviderId::Instagram,
        permalink: format!("https://www.instagram.com/reel/{code}/"),
        author: author(media.get("user").unwrap_or(&Value::Null)),
        hashtags: extract_hashtags(&caption),
        caption,
        music: music(media),
        stats: stats(media),
        created_at: u64_of(media.get("taken_at"))
            .and_then(|s| i64::try_from(s).ok())
            .map(|s| s.saturating_mul(1000)),
        duration_ms: media
            .get("video_duration")
            .and_then(Value::as_f64)
            .filter(|secs| *secs > 0.0)
            .and_then(|secs| round_to_u64(secs * 1000.0)),
        thumbnail: best_image(media),
        aspect_ratio: aspect_ratio(
            u32_of(media.get("original_width")),
            u32_of(media.get("original_height")),
        ),
        sponsored: media.get("ad_id").is_some()
            || media
                .get("is_paid_partnership")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        media: content(media, &id)?,
        id,
    })
}

/// A list of media plus the cursor that asks for the next page.
#[derive(Debug, Clone, PartialEq)]
pub struct MediaPage {
    pub items: Vec<FeedItem>,
    pub next: Option<String>,
}

/// Parses the answer to one of Instagram's GraphQL queries that list media:
/// the Reels tab, a profile's posts, a search.
///
/// The connections' names (`xdt_api__v1__clips__home__connection_v2`,
/// `xdt_api__v1__feed__user_timeline_graphql_connection` at the time of
/// writing) change with Instagram's schema, and each nests its media
/// differently, so the media are found by their shape instead: every object
/// with a shortcode, an id and something to show. The cursor comes from the
/// connection's `page_info`.
pub fn query_page(response: &Value) -> Result<MediaPage, ProviderError> {
    check_status(response)?;
    if response.get("require_login").and_then(Value::as_bool) == Some(true) {
        return Err(ProviderError::SessionExpired);
    }
    let mut found = Vec::new();
    collect_media(response, &mut found);
    let mut items: Vec<FeedItem> = Vec::new();
    for media in found {
        match parse_media(media) {
            Ok(item) if !items.iter().any(|i| i.key == item.key) => items.push(item),
            Ok(_) => {}
            Err(error) => tracing::debug!(%error, "skipping malformed Instagram media"),
        }
    }
    if items.is_empty() {
        if let Some(errors) = graphql_errors(response) {
            return Err(ProviderError::parse(format!(
                "Instagram's query failed: {errors}"
            )));
        }
        // An empty connection is a feed that ended; no connection at all is
        // an answer of a shape we do not know.
        if find_first(response, "edges").is_none_or(|edges| !edges.is_array()) {
            return Err(ProviderError::parse(format!(
                "Instagram's answer has no posts (it has {})",
                shape(response)
            )));
        }
    }
    let page_info = find_first(response, "page_info");
    let more = page_info
        .and_then(|info| info.get("has_next_page"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let next = page_info
        .and_then(|info| str_of(info, "end_cursor"))
        .filter(|_| more)
        .map(str::to_owned);
    Ok(MediaPage { items, next })
}

/// Media objects anywhere in a GraphQL answer: objects with a shortcode,
/// an id and something to show. Their own children (carousel items) are
/// part of them, not separate media.
fn collect_media<'a>(value: &'a Value, out: &mut Vec<&'a Value>) {
    match value {
        Value::Object(map) => {
            let is_media = map.contains_key("code")
                && (map.contains_key("pk") || map.contains_key("id"))
                && ["video_versions", "image_versions2", "carousel_media"]
                    .iter()
                    .any(|key| map.get(*key).is_some_and(|v| !v.is_null()));
            if is_media {
                out.push(value);
            } else {
                map.values().for_each(|v| collect_media(v, out));
            }
        }
        Value::Array(items) => items.iter().for_each(|v| collect_media(v, out)),
        _ => {}
    }
}

/// The messages of a GraphQL `errors` list, if it has any.
fn graphql_errors(response: &Value) -> Option<String> {
    let messages: Vec<&str> = response
        .get("errors")?
        .as_array()?
        .iter()
        .map(|error| str_of(error, "message").unwrap_or("an error without a message"))
        .collect();
    (!messages.is_empty()).then(|| messages.join(" / "))
}

/// The keys of an answer and of its `data`, for an error message: enough
/// to tell which shape Instagram sent, nothing from the content.
fn shape(response: &Value) -> String {
    let keys = |value: Option<&Value>| {
        value
            .and_then(Value::as_object)
            .map(|map| map.keys().cloned().collect::<Vec<_>>().join(", "))
            .filter(|keys| !keys.is_empty())
    };
    match (keys(Some(response)), keys(response.get("data"))) {
        (Some(top), Some(data)) => format!("keys {top}; data keys {data}"),
        (Some(top), None) => format!("keys {top}"),
        _ => "no keys".to_owned(),
    }
}

/// A GraphQL query one of Instagram's pages loads its posts with, as
/// Instagram itself names it: in the page's document ([`reels_document`]) or
/// in the page's code ([`route`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageQuery {
    /// The query's number (`doc_id`), which changes every few weeks.
    pub doc_id: String,
    /// The query's name (`fb_api_req_friendly_name`).
    pub name: String,
    /// The variables the page asks the query with: whose posts, how many,
    /// and the flags Instagram's web client is built with.
    #[serde(default)]
    pub variables: Map<String, Value>,
}

/// One of the queries a page starts with, under the name the page's code
/// gives it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RouteQuery {
    pub key: String,
    #[serde(flatten)]
    pub query: PageQuery,
}

/// What Instagram's own client says about one of Instagram's pages (see
/// `queries.js`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    /// Whether the client runs for an account.
    #[serde(default)]
    pub signed_in: bool,
    /// Instagram has no such page.
    #[serde(default)]
    pub missing: bool,
    /// Where the client's code was not what the script knows.
    #[serde(default)]
    pub problem: Option<String>,
    /// The module of the client that the page starts from.
    #[serde(default)]
    pub entry_point: Option<String>,
    /// The queries the page starts with, in the client's order.
    #[serde(default)]
    pub queries: Vec<RouteQuery>,
}

/// Which of a page's queries lists its posts: the name the page's code gives
/// it, or failing that a word of the query's own name. Instagram renames
/// either now and then, rarely both at once.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wanted {
    pub keys: &'static [&'static str],
    pub words: &'static [&'static str],
}

impl Route {
    /// The query that lists the page's posts.
    pub fn query(&self, wanted: Wanted) -> Option<&PageQuery> {
        self.queries
            .iter()
            .find(|found| wanted.keys.contains(&found.key.as_str()))
            .or_else(|| {
                self.queries.iter().find(|found| {
                    wanted
                        .words
                        .iter()
                        .any(|word| found.query.name.contains(word))
                })
            })
            .map(|found| &found.query)
    }

    /// The names of the page's queries, for a message.
    pub fn names(&self) -> String {
        if self.queries.is_empty() {
            return "no queries".to_owned();
        }
        self.queries
            .iter()
            .map(|found| format!("{} ({})", found.query.name, found.key))
            .collect::<Vec<_>>()
            .join(", ")
    }
}

/// Reads what `queries.js` answered.
pub fn route(answer: &Value) -> Result<Route, ProviderError> {
    Route::deserialize(answer).map_err(|error| {
        ProviderError::parse(format!(
            "Instagram's page answered something else than its queries: {error}"
        ))
    })
}

/// What Instagram's Reels page (`/reels/`) comes with.
#[derive(Debug, Clone, PartialEq)]
pub struct ReelsDocument {
    /// The query the page loads its reels with.
    pub query: PageQuery,
    /// The first reels, when the page came with the query's answer, as it
    /// does for a browser.
    pub first: Option<MediaPage>,
    /// Whether Instagram made the page for an account.
    pub signed_in: bool,
}

/// One of the queries Instagram's server expects a page to start with.
struct Preloader<'a> {
    id: &'a str,
    query: PageQuery,
    signed_in: bool,
}

/// Reads Instagram's Reels page.
///
/// Instagram's pages come with their data as JSON in `<script>` elements.
/// One of them lists the queries the page starts with (`expectedPreloaders`:
/// each with its number, name and variables), others hold the answers the
/// server already has for them (`RelayPrefetchedStreamCache`), in one piece
/// or in several. The Reels query is the one whose answer has reels; on a
/// page without answers, the one named after Reels or Clips.
pub fn reels_document(html: &str) -> Result<ReelsDocument, ProviderError> {
    let scripts = json_scripts(html);
    let mut preloaders = Vec::new();
    let mut answers: Vec<(&str, &Value)> = Vec::new();
    for script in &scripts {
        collect_preloaders(script, &mut preloaders);
        collect_answers(script, &mut answers);
    }

    let signed_in = preloaders.iter().any(|preloader| preloader.signed_in);
    let with_reels = preloaders.iter().position(|preloader| {
        answers
            .iter()
            .filter(|(id, _)| *id == preloader.id)
            .any(|(_, answer)| has_media(answer))
    });
    let by_name = || {
        preloaders.iter().position(|preloader| {
            ["Clips", "Reels"]
                .iter()
                .any(|word| preloader.query.name.contains(word))
        })
    };
    let Some(chosen) = with_reels.or_else(by_name) else {
        let names: Vec<&str> = preloaders.iter().map(|p| p.query.name.as_str()).collect();
        let title = html_title(html).unwrap_or_else(|| "no title".to_owned());
        return Err(ProviderError::parse(format!(
            "Instagram's Reels page names no Reels query (the page is titled {title:?} and starts with {})",
            if names.is_empty() {
                "no queries".to_owned()
            } else {
                names.join(", ")
            }
        )));
    };
    let preloader = preloaders.swap_remove(chosen);
    let first = with_reels
        .map(|_| {
            let parts = answers
                .iter()
                .filter(|(id, _)| *id == preloader.id)
                .map(|(_, answer)| (*answer).clone())
                .collect();
            query_page(&Value::Array(parts))
        })
        .transpose()?;
    Ok(ReelsDocument {
        query: preloader.query,
        first,
        signed_in,
    })
}

/// The JSON `<script>` elements of a page; what does not parse is skipped.
fn json_scripts(html: &str) -> Vec<Value> {
    let mut scripts = Vec::new();
    let mut rest = html;
    while let Some(open) = rest.find("<script") {
        rest = &rest[open..];
        let Some(tag_end) = rest.find('>') else { break };
        let (tag, after) = rest.split_at(tag_end + 1);
        let Some(close) = after.find("</script") else {
            break;
        };
        if tag.contains("application/json")
            && let Ok(json) = serde_json::from_str(after[..close].trim())
        {
            scripts.push(json);
        }
        rest = &after[close..];
    }
    scripts
}

/// Every entry of an `expectedPreloaders` list anywhere in `value`.
fn collect_preloaders<'a>(value: &'a Value, out: &mut Vec<Preloader<'a>>) {
    match value {
        Value::Object(map) => {
            for entry in map
                .get("expectedPreloaders")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let (Some(id), Some(doc_id), Some(name)) = (
                    str_of(entry, "preloaderID"),
                    id_of(entry, "queryID").filter(|id| id.bytes().all(|b| b.is_ascii_digit())),
                    str_of(entry, "queryName"),
                ) else {
                    continue;
                };
                out.push(Preloader {
                    id,
                    query: PageQuery {
                        doc_id,
                        name: name.to_owned(),
                        variables: entry
                            .get("variables")
                            .and_then(Value::as_object)
                            .cloned()
                            .unwrap_or_default(),
                    },
                    signed_in: id_of(entry, "actorID").is_some_and(|actor| actor != "0"),
                });
            }
            map.values().for_each(|v| collect_preloaders(v, out));
        }
        Value::Array(items) => items.iter().for_each(|v| collect_preloaders(v, out)),
        _ => {}
    }
}

/// Every answer the page came with, with the id of the preloader it is for:
/// `["RelayPrefetchedStreamCache", "next", [], [id, { "__bbox": { "result" } }]]`.
fn collect_answers<'a>(value: &'a Value, out: &mut Vec<(&'a str, &'a Value)>) {
    match value {
        Value::Array(items) => {
            let answer = (items.first().and_then(Value::as_str)
                == Some("RelayPrefetchedStreamCache"))
            .then(|| items.get(3)?.as_array())
            .flatten()
            .and_then(|arguments| {
                Some((
                    arguments.first()?.as_str()?,
                    arguments.get(1)?.pointer("/__bbox/result")?,
                ))
            });
            match answer {
                Some(answer) => out.push(answer),
                None => items.iter().for_each(|v| collect_answers(v, out)),
            }
        }
        Value::Object(map) => map.values().for_each(|v| collect_answers(v, out)),
        _ => {}
    }
}

fn has_media(value: &Value) -> bool {
    let mut found = Vec::new();
    collect_media(value, &mut found);
    !found.is_empty()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn keeps_what_instagram_said_when_it_fails() {
        assert_eq!(failure(200, r#"{"status":"ok","items":[]}"#), None);
        assert_eq!(failure(200, "{}"), None);
        assert_eq!(
            failure(
                429,
                r#"{"message":"Please wait a few minutes before you try again.","require_login":false,"status":"fail"}"#
            )
            .as_deref(),
            Some("Please wait a few minutes before you try again.")
        );
        assert_eq!(
            failure(
                200,
                r#"{"status":"fail","message":"feedback_required","feedback_title":"Try again later"}"#
            )
            .as_deref(),
            Some("feedback_required / Try again later")
        );
        assert_eq!(
            failure(302, "<!DOCTYPE html>").as_deref(),
            Some("an HTML page")
        );
        assert_eq!(
            failure(
                429,
                "<!DOCTYPE html><html><head><TITLE>\n  Page couldn't load • Instagram\n</title></head><body>secret</body></html>"
            )
            .as_deref(),
            Some("an HTML page titled \"Page couldn't load • Instagram\"")
        );
        assert_eq!(failure(500, "").as_deref(), Some("an empty reply"));
        assert_eq!(
            failure(
                429,
                "<html><title>Page Not Found &bull; Instagram</title></html>"
            )
            .as_deref(),
            Some("an HTML page titled \"Page Not Found • Instagram\"")
        );
    }

    #[test]
    fn tells_a_gone_endpoint_from_other_pages() {
        // What /api/v1/clips/discover/ answers now.
        let missing = "<!DOCTYPE html><html><head><title>Page Not Found &bull; Instagram</title>";
        assert!(is_missing_page(429, missing));
        assert!(is_missing_page(
            404,
            "<!DOCTYPE html><html><title>Instagram</title>"
        ));
        assert!(!is_missing_page(
            200,
            "<!DOCTYPE html><title>Login &bull; Instagram</title>"
        ));
        assert!(!is_missing_page(404, r#"{"message":"Page not found"}"#));
        assert!(!is_missing_page(
            429,
            "<html><title>Page couldn't load</title>"
        ));
    }

    #[test]
    fn maps_error_envelopes() {
        assert!(check_status(&json!({ "status": "ok" })).is_ok());
        assert_eq!(
            check_status(&json!({ "status": "fail", "message": "login_required" })),
            Err(ProviderError::SessionExpired)
        );
        assert!(matches!(
            check_status(&json!({ "status": "fail", "message": "checkpoint_required" })),
            Err(ProviderError::Challenge { .. })
        ));
        assert!(matches!(
            check_status(
                &json!({ "status": "fail", "message": "Please wait a few minutes before you try again." })
            ),
            Err(ProviderError::RateLimited { .. })
        ));
    }

    fn reel(code: &str) -> Value {
        json!({
            "pk": format!("1{code}"),
            "code": code,
            "user": { "pk": "7", "username": "someone" },
            "video_versions": [{ "width": 720, "height": 1280, "url": "https://scontent.cdninstagram.com/v.mp4" }],
        })
    }

    #[test]
    fn finds_reels_whatever_the_connection_is_called() {
        let response = json!({
            "data": { "xdt_renamed_connection": {
                "edges": [
                    { "node": { "media": reel("A") } },
                    { "node": { "media": reel("B"), "related": { "media": reel("A") } } },
                ],
                "page_info": { "end_cursor": "C", "has_next_page": true },
            } }
        });
        let page = query_page(&response).unwrap();
        let codes: Vec<&str> = page.items.iter().map(|i| i.permalink.as_str()).collect();
        assert_eq!(
            codes,
            [
                "https://www.instagram.com/reel/A/",
                "https://www.instagram.com/reel/B/"
            ]
        );
        assert_eq!(page.next.as_deref(), Some("C"));
    }

    #[test]
    fn a_carousel_is_one_item() {
        let image = json!({ "candidates": [{ "width": 1080, "url": "https://scontent.cdninstagram.com/i.jpg" }] });
        let carousel = json!({
            "pk": "20",
            "code": "K",
            "media_type": 8,
            "carousel_media": [
                { "pk": "21", "code": "K1", "image_versions2": image },
                { "pk": "22", "code": "K2", "image_versions2": image },
            ],
        });
        let response = json!({ "data": { "c": { "edges": [{ "node": { "media": carousel } }] } } });
        assert_eq!(query_page(&response).unwrap().items.len(), 1);
    }

    #[test]
    fn an_empty_connection_ends_the_feed() {
        let response = json!({ "data": { "c": {
            "edges": [],
            "page_info": { "end_cursor": "C", "has_next_page": false },
        } } });
        let page = query_page(&response).unwrap();
        assert!(page.items.is_empty());
        assert_eq!(page.next, None);
    }

    #[test]
    fn says_what_a_reels_answer_without_reels_had() {
        let error =
            query_page(&json!({ "data": { "something_else": {} }, "extensions": {} })).unwrap_err();
        assert_eq!(
            error,
            ProviderError::parse(
                "Instagram's answer has no posts (it has keys data, extensions; data keys something_else)"
            )
        );
        let error = query_page(&json!({
            "data": null,
            "errors": [{ "message": "Query not found" }, {}],
        }))
        .unwrap_err();
        assert_eq!(
            error,
            ProviderError::parse(
                "Instagram's query failed: Query not found / an error without a message"
            )
        );
    }

    #[test]
    fn reels_answers_that_need_a_login() {
        assert_eq!(
            query_page(&json!({ "require_login": true, "status": "ok" })),
            Err(ProviderError::SessionExpired)
        );
        assert_eq!(
            query_page(&json!({ "status": "fail", "message": "login_required" })),
            Err(ProviderError::SessionExpired)
        );
    }

    /// A Reels page that starts with `preloaders` and came with `answers`
    /// (each a preloader id and one piece of its answer).
    fn reels_html(preloaders: &Value, answers: &[(&str, Value)]) -> String {
        let script = |json: &Value| {
            format!(
                r#"<script type="application/json" data-content-len="1" data-sjs>{json}</script>"#
            )
        };
        let mut html = String::from("<!DOCTYPE html><html><head><title>Instagram</title>");
        html.push_str(r#"<script type="application/json">not json</script>"#);
        html.push_str("<script>window.somethingElse = {};</script>");
        html.push_str(&script(&json!({ "require": [["ScheduledServerJS", "handle", null, [{ "__bbox": {
            "require": [["CometPlatformRootClient", "initialize", [], [{ "expectedPreloaders": preloaders }]]],
        } }]]] })));
        for (id, answer) in answers {
            html.push_str(&script(
                &json!({ "require": [["ScheduledServerJS", "handle", null, [{ "__bbox": {
                "require": [["RelayPrefetchedStreamCache", "next", [], [id, { "__bbox": answer }]]],
            } }]]] }),
            ));
        }
        html.push_str("</head><body></body></html>");
        html
    }

    fn preloader(id: &str, name: &str, actor: &str) -> Value {
        json!({
            "actorID": actor,
            "preloaderID": id,
            "queryID": "9000",
            "variables": { "first": 8, "flag": true },
            "queryName": name,
            "preloadOnQueryAstLoad": true,
        })
    }

    #[test]
    fn reads_the_query_and_the_first_reels_from_the_reels_page() {
        let answer = json!({ "complete": true, "result": { "data": { "feed": {
            "edges": [{ "node": reel("A") }, { "node": { "media": reel("B") } }],
            "page_info": { "end_cursor": "C", "has_next_page": true },
        } } } });
        let html = reels_html(
            &json!([
                preloader("adp_Other_1", "PolarisNavigationQuery", "7"),
                preloader("adp_Reels_2", "SomeRenamedQuery", "7"),
            ]),
            &[
                (
                    "adp_Other_1",
                    json!({ "result": { "data": { "viewer": {} } } }),
                ),
                ("adp_Reels_2", answer),
            ],
        );
        let document = reels_document(&html).unwrap();
        // Found by its answer, whatever Instagram calls it.
        assert_eq!(document.query.name, "SomeRenamedQuery");
        assert_eq!(document.query.doc_id, "9000");
        assert_eq!(
            Value::Object(document.query.variables.clone()),
            json!({ "first": 8, "flag": true })
        );
        assert!(document.signed_in);
        let first = document.first.unwrap();
        assert_eq!(first.items.len(), 2);
        assert_eq!(first.next.as_deref(), Some("C"));
    }

    #[test]
    fn puts_an_answer_that_came_in_pieces_together() {
        let html = reels_html(
            &json!([preloader(
                "adp_Reels_2",
                "PolarisClipsTabDesktopContainerQuery",
                "0"
            )]),
            &[
                (
                    "adp_Reels_2",
                    json!({ "result": { "data": { "feed": { "edges": [{ "node": { "media": reel("A") } }] } } } }),
                ),
                (
                    "adp_Reels_2",
                    json!({ "result": { "label": "stream", "path": ["feed", "edges", 1], "data": { "node": { "media": reel("B") } } } }),
                ),
                (
                    "adp_Reels_2",
                    json!({ "result": { "label": "defer", "path": ["feed"], "data": { "page_info": { "end_cursor": "C", "has_next_page": true } } } }),
                ),
            ],
        );
        let document = reels_document(&html).unwrap();
        assert!(!document.signed_in);
        let first = document.first.unwrap();
        assert_eq!(first.items.len(), 2);
        assert_eq!(first.next.as_deref(), Some("C"));
    }

    #[test]
    fn takes_the_query_by_its_name_from_a_page_without_answers() {
        let html = reels_html(
            &json!([
                preloader("adp_Other_1", "PolarisNavigationQuery", "7"),
                preloader("adp_Reels_2", "PolarisClipsTabDesktopContainerQuery", "7"),
                // Not a query number: not something to send.
                { "preloaderID": "adp_Bad_3", "queryID": "12x", "queryName": "PolarisPageQuery" },
            ]),
            &[],
        );
        let document = reels_document(&html).unwrap();
        assert_eq!(document.query.name, "PolarisClipsTabDesktopContainerQuery");
        assert_eq!(document.first, None);
    }

    #[test]
    fn says_what_a_page_without_a_reels_query_had() {
        let html = reels_html(
            &json!([preloader("adp_Other_1", "PolarisNavigationQuery", "7")]),
            &[],
        );
        assert_eq!(
            reels_document(&html).unwrap_err(),
            ProviderError::parse(
                "Instagram's Reels page names no Reels query (the page is titled \"Instagram\" and starts with PolarisNavigationQuery)"
            )
        );
        assert_eq!(
            reels_document("<html><title>Login &bull; Instagram</title></html>").unwrap_err(),
            ProviderError::parse(
                "Instagram's Reels page names no Reels query (the page is titled \"Login • Instagram\" and starts with no queries)"
            )
        );
    }

    const POSTS: Wanted = Wanted {
        keys: &["contentQuery"],
        words: &["ProfilePosts"],
    };

    #[test]
    fn reads_what_the_pages_code_says_it_asks() {
        let route = route(&json!({
            "signedIn": true,
            "entryPoint": "PolarisProfilePostsTabRoot.entrypoint",
            "queries": [
                { "key": "userQuery", "doc_id": "1", "name": "PolarisProfilePageContentQuery", "variables": { "id": "7" } },
                { "key": "contentQuery", "doc_id": "2", "name": "PolarisProfilePostsQuery", "variables": { "username": "someone" } },
            ],
        }))
        .unwrap();
        assert!(route.signed_in);
        assert!(!route.missing);
        let query = route.query(POSTS).unwrap();
        assert_eq!(query.doc_id, "2");
        assert_eq!(
            Value::Object(query.variables.clone()),
            json!({ "username": "someone" })
        );
        assert_eq!(
            route.names(),
            "PolarisProfilePageContentQuery (userQuery), PolarisProfilePostsQuery (contentQuery)"
        );
    }

    #[test]
    fn finds_a_renamed_query_by_the_other_name() {
        // The page's code calls it something else now.
        let renamed_key = route(&json!({ "queries": [
            { "key": "userQuery", "doc_id": "1", "name": "PolarisProfilePageContentQuery" },
            { "key": "postsQuery", "doc_id": "2", "name": "PolarisProfilePostsQuery" },
        ] }))
        .unwrap();
        assert_eq!(renamed_key.query(POSTS).unwrap().doc_id, "2");
        // The query itself is called something else now.
        let renamed_query = route(&json!({ "queries": [
            { "key": "contentQuery", "doc_id": "3", "name": "PolarisProfileGridQuery" },
        ] }))
        .unwrap();
        assert_eq!(renamed_query.query(POSTS).unwrap().doc_id, "3");
        // Neither is there.
        let neither = route(&json!({ "queries": [
            { "key": "userQuery", "doc_id": "1", "name": "PolarisProfilePageContentQuery" },
        ] }))
        .unwrap();
        assert_eq!(neither.query(POSTS), None);
    }

    #[test]
    fn reads_a_page_that_is_missing_or_not_understood() {
        let missing = route(&json!({ "signedIn": true, "missing": true })).unwrap();
        assert!(missing.missing);
        assert_eq!(missing.names(), "no queries");
        let problem =
            route(&json!({ "signedIn": false, "problem": "the page has no router" })).unwrap();
        assert_eq!(problem.problem.as_deref(), Some("the page has no router"));
        assert!(matches!(
            route(&json!("something else")),
            Err(ProviderError::Parse { .. })
        ));
    }
}
