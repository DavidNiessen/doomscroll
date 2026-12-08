//! # doomscroll-net
//!
//! Builds the HTTP clients used to talk to providers and their CDNs:
//!
//! * TLS through `rustls` with the `aws-lc-rs` provider, trusting Mozilla's root
//!   store plus (on desktop) the operating system's certificates. This works
//!   the same on every platform, including Android and iOS, without extra
//!   native setup.
//! * One cookie jar per identity (guest or account), shared between the API
//!   client and the media proxy so CDN requests carry the session cookies.

mod client;
mod tls;

pub use client::{CookieJar, NetHttpClient, cookie_header_value, parse_cookie_header};
pub use reqwest;
pub use tls::tls_config;

/// The user agent presented to providers by plain HTTP requests.
///
/// Mirrors a current desktop Chrome so providers serve their regular web API.
pub const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

/// Creates a pre-configured [`reqwest::ClientBuilder`].
pub fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .tls_backend_preconfigured(tls_config())
        .user_agent(USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .pool_idle_timeout(std::time::Duration::from_secs(60))
}
