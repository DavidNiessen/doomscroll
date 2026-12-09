//! Pure parsers for TikTok web API responses.

use std::cmp::Reverse;

use doomscroll_core::model::{
    Author, FeedItem, Image, Media, MediaUrl, Music, Stats, VideoVariant,
};
use doomscroll_core::{ItemKey, ProviderError, ProviderId};

use serde_json::Value;

use crate::util::{aspect_ratio, dedup_in_order, extract_hashtags, u64_of};

/// A page of items plus TikTok's own pagination fields.
#[derive(Debug, Clone, PartialEq)]
pub struct ItemPage {
    pub items: Vec<FeedItem>,
    pub has_more: bool,
    /// Numeric cursor for list endpoints that use one.
    pub cursor: Option<String>,
}

/// Checks TikTok's status envelope (`statusCode` / `status_code`).
pub fn check_status(response: &Value) -> Result<(), ProviderError> {
    let code = response
        .get("statusCode")
        .or_else(|| response.get("status_code"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    if code == 0 {
        return Ok(());
    }
    let message = response
        .get("statusMsg")
        .or_else(|| response.get("status_msg"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let lower = message.to_lowercase();
    Err(if lower.contains("captcha") || lower.contains("verif") {
        ProviderError::Challenge { message }
    } else if matches!(code, 10_201 | 10_202 | 10_221) || lower.contains("not exist") {
        ProviderError::NotFound {
            what: if message.is_empty() {
                "content".into()
            } else {
                message
            },
        }
    } else if code == 8 || lower.contains("login") {
        ProviderError::SessionExpired
    } else {
        ProviderError::parse(format!("TikTok status {code}: {message}"))
    })
}

/// Parses an item list response (`itemList` or `item_list`).
pub fn item_page(response: &Value) -> Result<ItemPage, ProviderError> {
    check_status(response)?;
    let list = response
        .get("itemList")
        .or_else(|| response.get("item_list"))
        .and_then(Value::as_array);
    let has_more = response
        .get("hasMore")
        .or_else(|| response.get("has_more"))
        .is_some_and(|v| v.as_bool().unwrap_or_else(|| v.as_i64() == Some(1)));

    let Some(list) = list else {
        if has_more {
            return Ok(ItemPage {
                items: Vec::new(),
                has_more,
                cursor: cursor_of(response),
            });
        }
        // An envelope without any list means TikTok refused the request,
        // typically because it was not signed or the session is flagged.
        return Err(ProviderError::refused(
            "TikTok returned no items for this request",
        ));
    };

    let items = list
        .iter()
        .map(|entry| entry.get("item").unwrap_or(entry))
        .filter_map(|item| match parse_item(item) {
            Ok(item) => Some(item),
            Err(error) => {
                tracing::debug!(%error, "skipping malformed TikTok item");
                None
            }
        })
        .collect();
    Ok(ItemPage {
        items,
        has_more,
        cursor: cursor_of(response),
    })
}

fn cursor_of(response: &Value) -> Option<String> {
    match response.get("cursor")? {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

fn first_url(value: Option<&Value>) -> Option<&str> {
    let value = value?;
    value
        .as_str()
        .or_else(|| {
            value
                .get("UrlList")
                .or_else(|| value.get("urlList"))
                .or_else(|| value.get("url_list"))
                .and_then(|list| list.get(0))
                .and_then(Value::as_str)
        })
        .filter(|s| s.starts_with("http"))
}

fn u32_of(value: Option<&Value>) -> Option<u32> {
    u64_of(value).and_then(|v| u32::try_from(v).ok())
}

fn normalize_codec(codec: &str) -> String {
    let lower = codec.to_lowercase();
    if lower.contains("265") || lower.contains("hevc") || lower.contains("bytevc1") {
        "h265".into()
    } else if lower.contains("264") || lower.contains("avc") {
        "h264".into()
    } else {
        lower
    }
}

fn video_variants(video: &Value) -> Vec<VideoVariant> {
    let width = u32_of(video.get("width"));
    let height = u32_of(video.get("height"));
    let mut variants: Vec<VideoVariant> = video
        .get("bitrateInfo")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|info| {
            let play = info.get("PlayAddr")?;
            Some(VideoVariant {
                url: MediaUrl::new(first_url(Some(play))?),
                width: u32_of(play.get("Width")).or(width),
                height: u32_of(play.get("Height")).or(height),
                bitrate: u32_of(info.get("Bitrate")),
                codec: info
                    .get("CodecType")
                    .and_then(Value::as_str)
                    .map(normalize_codec),
            })
        })
        .collect();
    variants.sort_by_key(|v| Reverse(v.bitrate));

    if let Some(url) = first_url(video.get("playAddr"))
        && !variants.iter().any(|v| v.url.as_str() == url)
    {
        variants.push(VideoVariant {
            url: MediaUrl::new(url),
            width,
            height,
            bitrate: u32_of(video.get("bitrate")),
            codec: video
                .get("codecType")
                .and_then(Value::as_str)
                .map(normalize_codec),
        });
    }
    variants
}

fn image_post(post: &Value) -> Vec<Image> {
    post.get("images")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|image| {
            let url = first_url(image.get("imageURL").or_else(|| image.get("imageUrl")))?;
            Some(Image {
                url: MediaUrl::new(url),
                width: u32_of(image.get("imageWidth")),
                height: u32_of(image.get("imageHeight")),
            })
        })
        .collect()
}

fn author(author: &Value) -> Author {
    let handle = str_of(author, "uniqueId").unwrap_or_default().to_owned();
    Author {
        id: str_of(author, "id").unwrap_or(&handle).to_owned(),
        display_name: str_of(author, "nickname").unwrap_or(&handle).to_owned(),
        avatar: str_of(author, "avatarMedium")
            .or_else(|| str_of(author, "avatarThumb"))
            .map(Image::new),
        verified: author
            .get("verified")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        handle,
    }
}

/// Hashtags from the structured text annotations, challenges and caption.
fn hashtags(item: &Value, caption: &str) -> Vec<String> {
    let array = |key: &str| {
        item.get(key)
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
    };
    let annotated = array("textExtra")
        .iter()
        .filter_map(|t| str_of(t, "hashtagName"))
        .chain(
            array("challenges")
                .iter()
                .filter_map(|c| str_of(c, "title")),
        )
        .map(str::to_lowercase);
    dedup_in_order(annotated.chain(extract_hashtags(caption)))
}

fn media(item: &Value, video: &Value, id: &str) -> Result<Media, ProviderError> {
    if let Some(post) = item.get("imagePost") {
        let images = image_post(post);
        if !images.is_empty() {
            return Ok(Media::Images {
                images,
                audio: item
                    .get("music")
                    .and_then(|m| str_of(m, "playUrl"))
                    .map(MediaUrl::new),
            });
        }
    }
    let variants = video_variants(video);
    if variants.is_empty() {
        return Err(ProviderError::parse(format!(
            "TikTok item {id} has no media"
        )));
    }
    Ok(Media::Video { variants })
}

fn stats(item: &Value) -> Stats {
    // `statsV2` carries exact counts as strings; `stats` may be rounded.
    let stat = |key: &str| {
        u64_of(item.get("statsV2").and_then(|s| s.get(key)))
            .or_else(|| u64_of(item.get("stats").and_then(|s| s.get(key))))
    };
    Stats {
        views: stat("playCount"),
        likes: stat("diggCount"),
        comments: stat("commentCount"),
        shares: stat("shareCount"),
    }
}

/// Parses one TikTok `itemStruct`.
pub fn parse_item(item: &Value) -> Result<FeedItem, ProviderError> {
    let id = str_of(item, "id")
        .map(str::to_owned)
        .or_else(|| {
            item.get("id")
                .and_then(Value::as_u64)
                .map(|n| n.to_string())
        })
        .ok_or_else(|| ProviderError::parse("TikTok item without id"))?;
    let author = author(item.get("author").unwrap_or(&Value::Null));
    let caption = str_of(item, "desc").unwrap_or_default().to_owned();
    let video = item.get("video").unwrap_or(&Value::Null);
    let flag = |key: &str| item.get(key).and_then(Value::as_bool).unwrap_or(false);

    Ok(FeedItem {
        key: ItemKey::new(ProviderId::TikTok, &id),
        provider: ProviderId::TikTok,
        permalink: format!("https://www.tiktok.com/@{}/video/{id}", author.handle),
        author,
        hashtags: hashtags(item, &caption),
        caption,
        music: item.get("music").and_then(|m| {
            Some(Music {
                title: str_of(m, "title")?.to_owned(),
                artist: str_of(m, "authorName").unwrap_or_default().to_owned(),
            })
        }),
        stats: stats(item),
        created_at: u64_of(item.get("createTime"))
            .and_then(|secs| i64::try_from(secs).ok())
            .map(|secs| secs.saturating_mul(1000)),
        duration_ms: u64_of(video.get("duration")).map(|secs| secs.saturating_mul(1000)),
        media: media(item, video, &id)?,
        thumbnail: str_of(video, "cover")
            .or_else(|| str_of(video, "originCover"))
            .map(Image::new),
        aspect_ratio: aspect_ratio(u32_of(video.get("width")), u32_of(video.get("height"))),
        sponsored: flag("isAd") || flag("adAuthorization"),
        id,
    })
}

/// The challenge (hashtag) id from `/api/challenge/detail/`.
pub fn challenge_id(response: &Value) -> Result<String, ProviderError> {
    check_status(response)?;
    refused_without(response, "challengeInfo", "hashtag")?;
    response
        .pointer("/challengeInfo/challenge/id")
        .and_then(|v| {
            v.as_str()
                .map(str::to_owned)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .filter(|id| !id.is_empty())
        .ok_or_else(|| ProviderError::NotFound {
            what: "hashtag".into(),
        })
}

/// A lookup TikTok refused: it answers with an empty envelope. Telling the
/// user the hashtag or creator does not exist would send them looking for
/// a typo.
fn refusal(what: &str) -> ProviderError {
    ProviderError::refused(format!(
        "TikTok did not look up the {what} for this request"
    ))
}

/// A lookup answered without its `section` at all was refused; only an
/// answer that has the section but nobody in it means "not found".
fn refused_without(response: &Value, section: &str, what: &str) -> Result<(), ProviderError> {
    if response.get(section).is_some() {
        Ok(())
    } else {
        Err(refusal(what))
    }
}

/// The description of a creator in their profile page (`/@handle`): the
/// `webapp.user-detail` part of the data TikTok renders the page from. It
/// has the shape `/api/user/detail/` answered with; see [`sec_uid`].
pub fn profile_detail(html: &str) -> Result<Value, ProviderError> {
    const SCRIPT: &str = r#"id="__UNIVERSAL_DATA_FOR_REHYDRATION__""#;
    let data = html
        .find(SCRIPT)
        .and_then(|at| {
            let rest = &html[at..];
            let start = rest.find('>')? + 1;
            let end = start + rest[start..].find("</script")?;
            serde_json::from_str::<Value>(rest[start..end].trim()).ok()
        })
        // A page without its data is what TikTok serves a visitor it wants
        // checked first.
        .ok_or_else(|| refusal("creator"))?;
    data.pointer("/__DEFAULT_SCOPE__/webapp.user-detail")
        .cloned()
        .ok_or_else(|| refusal("creator"))
}

/// The `secUid` of a user from their description (see [`profile_detail`]).
///
/// A creator that does not exist comes with a status code (see
/// [`check_status`]). A refused lookup comes without one, but with an empty
/// `user`: `{"userInfo":{"shareMeta":{},"stats":{},"user":{}}}`.
pub fn sec_uid(response: &Value) -> Result<String, ProviderError> {
    check_status(response)?;
    let Some(user) = response
        .pointer("/userInfo/user")
        .and_then(Value::as_object)
        .filter(|user| !user.is_empty())
    else {
        return Err(refusal("creator"));
    };
    user.get("secUid")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| ProviderError::parse("TikTok described the creator without a secUid"))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn maps_status_codes() {
        assert!(check_status(&json!({ "statusCode": 0 })).is_ok());
        assert!(check_status(&json!({})).is_ok());
        assert!(matches!(
            check_status(&json!({ "statusCode": 10000, "statusMsg": "Please verify" })),
            Err(ProviderError::Challenge { .. })
        ));
        assert!(matches!(
            check_status(&json!({ "status_code": 10201, "status_msg": "" })),
            Err(ProviderError::NotFound { .. })
        ));
    }

    #[test]
    fn empty_envelope_is_a_refusal() {
        assert!(matches!(
            item_page(&json!({ "status_code": 0 })),
            Err(ProviderError::Refused { .. })
        ));
    }

    #[test]
    fn a_lookup_without_an_answer_is_a_refusal_not_a_missing_creator() {
        assert!(matches!(
            sec_uid(&json!({ "statusCode": 0 })),
            Err(ProviderError::Refused { .. })
        ));
        assert!(matches!(
            challenge_id(&json!({ "statusCode": 0, "extra": {} })),
            Err(ProviderError::Refused { .. })
        ));
    }

    #[test]
    fn a_creator_lookup_with_an_empty_user_is_a_refusal() {
        // What TikTok answered a signed-out lookup of @tiktok it refused.
        let refused = json!({ "userInfo": { "shareMeta": {}, "stats": {}, "user": {} } });
        assert!(matches!(
            sec_uid(&refused),
            Err(ProviderError::Refused { .. })
        ));
        assert!(matches!(
            sec_uid(&json!({ "statusCode": 0, "userInfo": {} })),
            Err(ProviderError::Refused { .. })
        ));
    }

    #[test]
    fn a_creator_described_without_its_id_is_a_change_on_tiktoks_side() {
        assert!(matches!(
            sec_uid(&json!({ "userInfo": { "user": { "uniqueId": "tiktok" } } })),
            Err(ProviderError::Parse { .. })
        ));
    }

    #[test]
    fn a_lookup_that_finds_nobody_is_not_found() {
        assert!(matches!(
            sec_uid(&json!({ "statusCode": 10221, "statusMsg": "user not exist" })),
            Err(ProviderError::NotFound { .. })
        ));
        assert!(matches!(
            challenge_id(&json!({ "statusCode": 0, "challengeInfo": {} })),
            Err(ProviderError::NotFound { .. })
        ));
        assert_eq!(
            sec_uid(&json!({ "userInfo": { "user": { "secUid": "MS4w" } } })).unwrap(),
            "MS4w"
        );
    }

    #[test]
    fn reads_a_creator_from_their_profile_page() {
        let page = r#"<html><head><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">
            {"__DEFAULT_SCOPE__":{"webapp.app-context":{},"webapp.user-detail":{"userInfo":{"user":{"secUid":"MS4w"}},"statusCode":0}}}
            </script></head></html>"#;
        assert_eq!(sec_uid(&profile_detail(page).unwrap()).unwrap(), "MS4w");

        // What TikTok's page says about a handle nobody has.
        let nobody = r#"<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{"__DEFAULT_SCOPE__":{"webapp.user-detail":{"statusCode":10221,"statusMsg":"","needFix":true}}}</script>"#;
        assert!(matches!(
            sec_uid(&profile_detail(nobody).unwrap()),
            Err(ProviderError::NotFound { .. })
        ));
    }

    #[test]
    fn a_profile_page_without_its_data_is_a_refusal() {
        for page in [
            "<html><body>Verify to continue</body></html>",
            r#"<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">not json</script>"#,
            r#"<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{"__DEFAULT_SCOPE__":{"webapp.app-context":{}}}</script>"#,
        ] {
            assert!(
                matches!(profile_detail(page), Err(ProviderError::Refused { .. })),
                "{page}"
            );
        }
    }

    #[test]
    fn normalizes_codecs() {
        assert_eq!(normalize_codec("h265_hvc1"), "h265");
        assert_eq!(normalize_codec("bytevc1"), "h265");
        assert_eq!(normalize_codec("h264"), "h264");
    }
}
