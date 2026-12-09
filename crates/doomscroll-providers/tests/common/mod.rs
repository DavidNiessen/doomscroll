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

/// Runs a page script in Node, in a stand-in for the provider's page.
///
/// `page` is JavaScript that sets the page up (on `window`, which is also
/// the global object); `expression` is evaluated after it, may be a promise,
/// and its result comes back as JSON. `None` where Node is not installed.
pub fn run_in_page(page: &str, expression: &str) -> Option<serde_json::Value> {
    let program = format!(
        r"
        globalThis.window = globalThis;
        // Node has its own of these; the page's replace them.
        for (const name of ['navigator', 'performance']) {{
          Object.defineProperty(globalThis, name, {{ value: {{}}, writable: true, configurable: true }});
        }}
        {page}
        Promise.resolve({expression}).then(
          (result) => process.stdout.write(JSON.stringify(result ?? null)),
          (error) => {{ console.error(error); process.exit(1); }},
        );
        "
    );
    let output = std::process::Command::new("node")
        .arg("-e")
        .arg(program)
        .output()
        .ok()?;
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    Some(serde_json::from_slice(&output.stdout).expect("the script returns JSON"))
}
