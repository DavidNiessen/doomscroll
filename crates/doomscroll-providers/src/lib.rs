//! # doomscroll-providers
//!
//! Adapters that turn TikTok, Instagram Reels and YouTube Shorts feeds into
//! Doomscroll's normalized [`FeedItem`](doomscroll_core::model::FeedItem)s.
//!
//! These adapters use the providers' undocumented web APIs. They are kept
//! small, parse defensively and are covered by fixture tests, so that a
//! provider-side change is quick to detect and fix. See `CONTRIBUTING.md`
//! for how to update a broken provider.

pub mod instagram;
pub mod tiktok;
mod util;
pub mod youtube;

use std::sync::Arc;

use doomscroll_core::ProviderId;
use doomscroll_core::provider::Provider;

/// All built-in providers, in display order.
pub fn all() -> Vec<Arc<dyn Provider>> {
    vec![
        Arc::new(tiktok::TikTok::new()),
        Arc::new(instagram::Instagram::new()),
        Arc::new(youtube::YouTube::new()),
    ]
}

/// The built-in provider for `id`.
pub fn get(id: ProviderId) -> Arc<dyn Provider> {
    match id {
        ProviderId::TikTok => Arc::new(tiktok::TikTok::new()),
        ProviderId::Instagram => Arc::new(instagram::Instagram::new()),
        ProviderId::YouTube => Arc::new(youtube::YouTube::new()),
    }
}
