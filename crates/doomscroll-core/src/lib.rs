//! # doomscroll-core
//!
//! Platform-independent heart of Doomscroll:
//!
//! * [`model`]: the normalized [`FeedItem`](model::FeedItem) every provider produces.
//! * [`provider`] and [`transport`]: the abstraction providers implement and
//!   the transports they use to reach the network.
//! * [`engine`]: pagination, de-duplication and filtering of feeds.
//! * [`filter`]: user-defined content filters.
//! * [`storage`]: the local SQLite database (boards, accounts, library, stats).
//!
//! Nothing in this crate depends on Tauri, so it can be tested headlessly.

pub mod engine;
pub mod error;
pub mod filter;
pub mod ids;
pub mod model;
pub mod provider;
pub mod source;
pub mod storage;
pub mod transport;

#[cfg(any(test, feature = "testing"))]
pub mod testing;

pub use error::{ProviderError, StorageError};
pub use ids::{AccountId, BoardId, CollectionId, FeedId, ItemKey, ProviderId};

/// Current time in milliseconds since the Unix epoch.
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}
