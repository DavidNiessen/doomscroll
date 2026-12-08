//! Shared helpers for provider fixture tests.

#![allow(dead_code)]

use std::sync::Arc;

use doomscroll_core::transport::{Locale, Session, SessionIdentity};
use doomscroll_net::{CookieJar, NetHttpClient};

/// Loads `tests/fixtures/<path>`.
pub fn fixture(path: &str) -> String {
    let full = format!("{}/tests/fixtures/{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("cannot read {full}: {e}"))
}

/// Whether live tests against the real provider APIs should run.
///
/// Set `DOOMSCROLL_LIVE_TESTS=1`. They are skipped by default because they
/// depend on the network and on the providers' current behaviour; CI runs
/// them on a schedule as an early warning that a provider changed.
pub fn live_enabled() -> bool {
    std::env::var("DOOMSCROLL_LIVE_TESTS").is_ok_and(|v| v == "1")
}

/// A real, logged-out HTTP session.
pub fn live_session() -> Session {
    Session {
        identity: SessionIdentity::Guest,
        http: Arc::new(NetHttpClient::new(CookieJar::new()).expect("client builds")),
        bridge: None,
        locale: Locale::default(),
    }
}
