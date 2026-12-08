//! The normalized feed item model shared by every provider.
//!
//! Providers translate their own API responses into these types, so the rest
//! of the application (feed engine, storage, UI) never has to know where an
//! item came from.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::ids::{ItemKey, ProviderId};

/// One entry in a feed: a short video, a photo carousel or an embedded clip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FeedItem {
    /// Globally unique key (`<provider>:<id>`).
    pub key: ItemKey,
    pub provider: ProviderId,
    /// The provider's own identifier for this item.
    pub id: String,
    /// Canonical public URL of the item on the provider's website.
    pub permalink: String,
    pub author: Author,
    /// Caption / description text. May be empty.
    #[serde(default)]
    pub caption: String,
    /// Hashtags without the leading `#`, lower-cased.
    #[serde(default)]
    pub hashtags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub music: Option<Music>,
    #[serde(default)]
    pub stats: Stats,
    /// Creation time in milliseconds since the Unix epoch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub created_at: Option<i64>,
    /// Duration in milliseconds, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub duration_ms: Option<u64>,
    pub media: Media,
    /// Poster image shown before playback starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub thumbnail: Option<Image>,
    /// Width / height of the media, used to size the player before it loads.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub aspect_ratio: Option<f32>,
    /// Advertisement or paid partnership.
    #[serde(default)]
    pub sponsored: bool,
}

impl FeedItem {
    /// Text used for keyword filters and full-text search.
    pub fn searchable_text(&self) -> String {
        let mut text = String::with_capacity(self.caption.len() + 64);
        text.push_str(&self.caption);
        for tag in &self.hashtags {
            text.push_str(" #");
            text.push_str(tag);
        }
        if let Some(music) = &self.music {
            text.push(' ');
            text.push_str(&music.title);
        }
        text
    }
}

/// The creator of an item.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Author {
    /// Provider specific, stable identifier.
    pub id: String,
    /// Public handle without the leading `@`.
    pub handle: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub avatar: Option<Image>,
    #[serde(default)]
    pub verified: bool,
}

/// Audio track information.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Music {
    pub title: String,
    #[serde(default)]
    pub artist: String,
}

/// Engagement counters. Missing values mean the provider did not report them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Stats {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub views: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub likes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub comments: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub shares: Option<u64>,
}

/// The playable content of an item.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Media {
    /// Progressive video files, best quality first.
    Video { variants: Vec<VideoVariant> },
    /// A photo carousel, optionally with a background audio track.
    Images {
        images: Vec<Image>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        audio: Option<MediaUrl>,
    },
    /// Content that can only be played through the provider's official
    /// embeddable player (e.g. YouTube). Our own controls drive the embed.
    Embed {
        #[serde(rename = "videoId")]
        video_id: String,
    },
}

impl Media {
    /// The URLs that the media proxy will be asked to serve for this item.
    pub fn urls(&self) -> Vec<&MediaUrl> {
        match self {
            Self::Video { variants } => variants.iter().map(|v| &v.url).collect(),
            Self::Images { images, audio } => {
                images.iter().map(|i| &i.url).chain(audio.iter()).collect()
            }
            Self::Embed { .. } => Vec::new(),
        }
    }
}

/// One encoding of a video.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VideoVariant {
    pub url: MediaUrl,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub height: Option<u32>,
    /// Bits per second, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub bitrate: Option<u32>,
    /// Codec hint such as `h264` or `h265`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub codec: Option<String>,
}

/// A still image.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Image {
    pub url: MediaUrl,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub height: Option<u32>,
}

impl Image {
    pub fn new(url: impl Into<String>) -> Self {
        Self {
            url: MediaUrl::new(url),
            width: None,
            height: None,
        }
    }
}

/// A media URL.
///
/// Providers fill this with the upstream (CDN) URL. Before items reach the UI
/// the application rewrites it to a URL served by the local media proxy, which
/// adds the cookies and headers the CDN requires and caches the bytes.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(transparent)]
#[ts(export)]
pub struct MediaUrl(String);

impl MediaUrl {
    pub fn new(url: impl Into<String>) -> Self {
        Self(url.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn into_string(self) -> String {
        self.0
    }
}

#[cfg(any(test, feature = "testing"))]
pub(crate) mod fixtures {
    use super::{Author, FeedItem, ItemKey, Media, MediaUrl, ProviderId, Stats, VideoVariant};

    /// A minimal video item for tests.
    pub fn video_item(provider: ProviderId, id: &str) -> FeedItem {
        FeedItem {
            key: ItemKey::new(provider, id),
            provider,
            id: id.to_owned(),
            permalink: format!("https://example.com/{id}"),
            author: Author {
                id: format!("author-{id}"),
                handle: format!("creator_{id}"),
                display_name: format!("Creator {id}"),
                avatar: None,
                verified: false,
            },
            caption: format!("Caption for {id}"),
            hashtags: vec!["fyp".to_owned()],
            music: None,
            stats: Stats::default(),
            created_at: None,
            duration_ms: Some(15_000),
            media: Media::Video {
                variants: vec![VideoVariant {
                    url: MediaUrl::new(format!("https://cdn.example.com/{id}.mp4")),
                    width: Some(720),
                    height: Some(1280),
                    bitrate: None,
                    codec: Some("h264".to_owned()),
                }],
            },
            thumbnail: None,
            aspect_ratio: Some(9.0 / 16.0),
            sponsored: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_media_as_tagged_union() {
        let media = Media::Embed {
            video_id: "abc".into(),
        };
        let json = serde_json::to_value(&media).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "kind": "embed", "videoId": "abc" })
        );
    }

    #[test]
    fn searchable_text_includes_hashtags_and_music() {
        let mut item = fixtures::video_item(ProviderId::TikTok, "1");
        item.music = Some(Music {
            title: "Original sound".into(),
            artist: String::new(),
        });
        let text = item.searchable_text();
        assert!(text.contains("#fyp"));
        assert!(text.contains("Original sound"));
    }

    #[test]
    fn media_urls_cover_all_assets() {
        let media = Media::Images {
            images: vec![Image::new("a"), Image::new("b")],
            audio: Some(MediaUrl::new("c")),
        };
        let urls: Vec<_> = media.urls().into_iter().map(MediaUrl::as_str).collect();
        assert_eq!(urls, ["a", "b", "c"]);
    }
}
