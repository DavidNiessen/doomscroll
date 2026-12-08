//! # doomscroll-media
//!
//! The media proxy: serves provider videos, audio and images to the app's
//! webviews through a custom URI scheme.
//!
//! Feed items carry CDN URLs that expire, check cookies or the `Referer`,
//! and point at hosts the app's content security policy does not allow. The
//! app registers each URL with the [`MediaProxy`] and gives the UI an opaque
//! [`media_url`] instead. Requests to that URL are answered with HTTP range
//! responses from a block cache on disk, so videos start quickly, seek
//! without re-downloading and keep playing after their CDN link expired.
//!
//! The proxy speaks plain `http` request and response types, so it does not
//! depend on Tauri; the app connects it to an asynchronous URI scheme
//! protocol.

mod cache;
mod error;
mod proxy;
mod range;
mod registry;
mod upstream;

pub use error::MediaError;
pub use proxy::{MediaProxy, ProxyConfig};
pub use range::{ByteRange, ContentRange};
pub use registry::{MediaContext, MediaKind, Registration};

/// The custom URI scheme the app registers for the proxy.
pub const SCHEME: &str = "dsmedia";

/// The URL under which the app's webviews load the media behind `token`.
///
/// Webviews address custom schemes differently: WebView2 (Windows) and
/// Android's WebView only load them as `http://<scheme>.localhost/`.
pub fn media_url(token: &str) -> String {
    if cfg!(any(windows, target_os = "android")) {
        format!("http://{SCHEME}.localhost/{token}")
    } else {
        format!("{SCHEME}://localhost/{token}")
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn builds_media_urls_for_the_platform() {
        let url = super::media_url("abc");
        if cfg!(any(windows, target_os = "android")) {
            assert_eq!(url, "http://dsmedia.localhost/abc");
        } else {
            assert_eq!(url, "dsmedia://localhost/abc");
        }
    }
}
