//! Turns feed items into what the UI may load: media URLs point at the
//! media proxy instead of provider CDNs, and only the video variants worth
//! playing are kept.

use std::cmp::Reverse;
use std::sync::Arc;

use doomscroll_core::model::{FeedItem, Image, Media, MediaUrl, VideoVariant};
use doomscroll_core::storage::VideoQuality;
use doomscroll_media::{MediaContext, MediaKind, MediaProxy, Registration, media_url};
use url::Url;

/// How many variants the UI gets: the best one and a fallback the player
/// tries when the first cannot be decoded (HEVC is missing on many systems).
const MAX_VARIANTS: usize = 2;

/// Rewrites items for one provider identity.
pub struct Presenter<'a> {
    pub proxy: &'a MediaProxy,
    pub context: &'a Arc<MediaContext>,
    pub quality: VideoQuality,
    /// [`Registration::Replace`] for fresh feed items,
    /// [`Registration::KeepExisting`] for stored ones.
    pub registration: Registration,
}

impl Presenter<'_> {
    /// A copy of `item` with proxied media. Assets the proxy refuses (a host
    /// outside the provider's media policy) are dropped rather than handed
    /// to the UI.
    pub fn present(&self, item: &FeedItem) -> FeedItem {
        let mut item = item.clone();
        let key = item.key.to_string();
        item.media = match item.media {
            Media::Video { variants } => Media::Video {
                variants: select_variants(&variants, self.quality)
                    .into_iter()
                    .filter_map(|mut variant| {
                        variant.url = self.proxied(&key, &variant.url, MediaKind::Video)?;
                        Some(variant)
                    })
                    .collect(),
            },
            Media::Images { images, audio } => Media::Images {
                images: images
                    .into_iter()
                    .filter_map(|image| self.image(&key, image))
                    .collect(),
                audio: audio.and_then(|url| self.proxied(&key, &url, MediaKind::Audio)),
            },
            embed @ Media::Embed { .. } => embed,
        };
        item.thumbnail = item.thumbnail.and_then(|image| self.image(&key, image));
        item.author.avatar = item.author.avatar.and_then(|image| self.image(&key, image));
        item
    }

    fn image(&self, key: &str, mut image: Image) -> Option<Image> {
        image.url = self.proxied(key, &image.url, MediaKind::Image)?;
        Some(image)
    }

    fn proxied(&self, item_key: &str, url: &MediaUrl, kind: MediaKind) -> Option<MediaUrl> {
        let cache_key = cache_key(item_key, url.as_str())?;
        match self.proxy.register(
            url.as_str(),
            kind,
            &cache_key,
            self.context,
            self.registration,
        ) {
            Ok(token) => Some(MediaUrl::new(media_url(&token))),
            Err(error) => {
                tracing::debug!(%error, item = item_key, "dropping media the proxy refused");
                None
            }
        }
    }
}

/// A key for the bytes behind `url` that survives link refreshes: CDN paths
/// name the file, while the query carries the expiring signature.
fn cache_key(item_key: &str, url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    Some(format!("{item_key}#{}", url.path()))
}

/// The variants to offer, best first, for the user's quality setting.
///
/// H.264 comes first because every webview decodes it; other codecs are
/// kept as the fallback, or first if nothing else exists. Within a codec,
/// the largest variant up to the quality cap wins.
pub fn select_variants(variants: &[VideoVariant], quality: VideoQuality) -> Vec<VideoVariant> {
    let cap = match quality {
        VideoQuality::High => u32::MAX,
        VideoQuality::Auto => 1080,
        VideoQuality::DataSaver => 540,
    };
    let mut ranked: Vec<&VideoVariant> = variants.iter().collect();
    ranked.sort_by_key(|variant| {
        let size = (resolution(variant), variant.bitrate.unwrap_or(0));
        let over_cap = resolution(variant) > cap;
        // Under the cap: largest first. Over it: smallest first.
        let order = if over_cap {
            (size, Reverse((0, 0)))
        } else {
            ((0, 0), Reverse(size))
        };
        (codec_rank(variant), over_cap, order)
    });

    let mut chosen: Vec<VideoVariant> = Vec::with_capacity(MAX_VARIANTS);
    if let Some(first) = ranked.first() {
        chosen.push((*first).clone());
        // Prefer a fallback in another codec; it covers decoding failures.
        let fallback = ranked
            .iter()
            .skip(1)
            .find(|variant| codec_rank(variant) != codec_rank(first))
            .or_else(|| ranked.get(1));
        if let Some(fallback) = fallback {
            chosen.push((*fallback).clone());
        }
    }
    chosen
}

/// The short side in pixels (the "p" of 1080p), or 0 when unknown.
fn resolution(variant: &VideoVariant) -> u32 {
    match (variant.width, variant.height) {
        (Some(width), Some(height)) => width.min(height),
        (Some(side), None) | (None, Some(side)) => side,
        (None, None) => 0,
    }
}

fn codec_rank(variant: &VideoVariant) -> u8 {
    match variant.codec.as_deref().map(str::to_ascii_lowercase) {
        Some(codec) if codec.contains("264") || codec.starts_with("avc") => 0,
        None => 1,
        Some(_) => 2,
    }
}

#[cfg(test)]
mod tests {
    use doomscroll_core::ProviderId;
    use doomscroll_core::provider::MediaPolicy;
    use doomscroll_core::testing::video_item;

    use super::*;

    fn variant(url: &str, short: u32, bitrate: u32, codec: &str) -> VideoVariant {
        VideoVariant {
            url: MediaUrl::new(url),
            width: Some(short),
            height: Some(short * 16 / 9),
            bitrate: Some(bitrate),
            codec: Some(codec.into()),
        }
    }

    fn urls(variants: &[VideoVariant]) -> Vec<&str> {
        variants.iter().map(|v| v.url.as_str()).collect()
    }

    #[test]
    fn prefers_h264_up_to_the_quality_cap() {
        let variants = [
            variant("h264-540", 540, 800, "h264"),
            variant("h264-720", 720, 1500, "h264"),
            variant("h264-1440", 1440, 6000, "h264"),
            variant("hevc-1080", 1080, 1200, "bytevc1"),
        ];
        assert_eq!(
            urls(&select_variants(&variants, VideoQuality::Auto)),
            ["h264-720", "hevc-1080"]
        );
        assert_eq!(
            urls(&select_variants(&variants, VideoQuality::High)),
            ["h264-1440", "hevc-1080"]
        );
        assert_eq!(
            urls(&select_variants(&variants, VideoQuality::DataSaver)),
            ["h264-540", "hevc-1080"]
        );
    }

    #[test]
    fn falls_back_to_the_smallest_variant_over_the_cap() {
        let variants = [
            variant("h264-1440", 1440, 6000, "h264"),
            variant("h264-1080", 1080, 3000, "h264"),
        ];
        assert_eq!(
            urls(&select_variants(&variants, VideoQuality::DataSaver)),
            ["h264-1080", "h264-1440"]
        );
    }

    #[test]
    fn handles_missing_metadata() {
        let unknown = VideoVariant {
            url: MediaUrl::new("only"),
            width: None,
            height: None,
            bitrate: None,
            codec: None,
        };
        assert_eq!(
            urls(&select_variants(&[unknown], VideoQuality::Auto)),
            ["only"]
        );
        assert!(select_variants(&[], VideoQuality::Auto).is_empty());
    }

    #[test]
    fn keys_cache_entries_by_item_and_path() {
        assert_eq!(
            cache_key("tiktok:1", "https://v16.tiktokcdn.com/abc/video.mp4?sig=1").as_deref(),
            Some("tiktok:1#/abc/video.mp4")
        );
        assert_eq!(
            cache_key("tiktok:1", "https://v19.tiktokcdn.com/abc/video.mp4?sig=2"),
            cache_key("tiktok:1", "https://v16.tiktokcdn.com/abc/video.mp4?sig=1")
        );
        assert_eq!(cache_key("x", "not a url"), None);
    }

    #[tokio::test]
    async fn rewrites_media_urls_to_the_proxy() {
        let dir = tempfile::tempdir().unwrap();
        let proxy = MediaProxy::open(doomscroll_media::ProxyConfig::new(dir.path().into()))
            .await
            .unwrap();
        let context = Arc::new(
            MediaContext::new(
                MediaPolicy {
                    allowed_hosts: vec!["cdn.example".into()],
                    referer: None,
                    send_cookies: false,
                },
                None,
                None,
            )
            .unwrap(),
        );
        let mut item = video_item(ProviderId::TikTok, "1");
        item.media = Media::Video {
            variants: vec![variant("https://cdn.example/v.mp4?sig=1", 720, 1, "h264")],
        };
        item.thumbnail = Some(Image::new("https://cdn.example/t.jpg"));
        item.author.avatar = Some(Image::new("https://evil.example/a.jpg"));

        let presenter = Presenter {
            proxy: &proxy,
            context: &context,
            quality: VideoQuality::Auto,
            registration: Registration::Replace,
        };
        let shown = presenter.present(&item);
        let Media::Video { variants } = &shown.media else {
            panic!("expected a video");
        };
        let prefix = media_url("");
        assert!(variants[0].url.as_str().starts_with(&prefix));
        assert!(shown.thumbnail.unwrap().url.as_str().starts_with(&prefix));
        assert!(shown.author.avatar.is_none(), "foreign hosts are dropped");
        // The original is untouched.
        assert!(item.thumbnail.unwrap().url.as_str().starts_with("https://"));
    }
}
