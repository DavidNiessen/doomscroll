//! Live smoke test of the page bridge: opens a hidden TikTok session and
//! loads one page of the For You feed through the real provider.
//!
//! ```sh
//! pnpm --filter @doomscroll/app build   # the app embeds the built UI
//! cargo run -p doomscroll --example bridge_smoke
//! ```
//!
//! On Linux without a display, run it under `xvfb-run`. The exit code is
//! non-zero if the feed could not be loaded. TikTok withholds feed items
//! from many datacenter networks even for its own web app, so run it from
//! a residential connection.

use std::sync::Arc;

use doomscroll_core::provider::Provider;
use doomscroll_core::source::FeedSource;
use doomscroll_core::transport::{Locale, Session, SessionIdentity};
use doomscroll_lib::bridge::TauriPageBridge;
use doomscroll_net::{CookieJar, NetHttpClient};
use doomscroll_providers::tiktok::TikTok;
use tauri::{AppHandle, Wry};
use tauri_plugin_webbridge::{Profile, SessionOptions, WebBridgeExt};
use url::Url;

async fn smoke(app: AppHandle<Wry>) -> Result<(), String> {
    let provider = TikTok::new();
    let origin = Url::parse(&provider.descriptor().origin).map_err(|e| e.to_string())?;
    // Keep the engine's own user agent: a foreign one contradicts the rest
    // of the page's fingerprint (`navigator.platform`, feature support).
    let options = SessionOptions::new(origin.clone(), Profile::Ephemeral);
    let bridge = app.webbridge();
    let session_id = bridge.open(options).await.map_err(|e| e.to_string())?;
    let user_agent = bridge
        .user_agent(&session_id)
        .await
        .map_err(|e| e.to_string())?;
    println!("session {session_id} loaded as {user_agent}");

    let http = NetHttpClient::new(CookieJar::new()).map_err(|e| e.to_string())?;
    let session = Session {
        identity: SessionIdentity::Guest,
        http: Arc::new(http),
        bridge: Some(Arc::new(TauriPageBridge::new(
            app.clone(),
            session_id.clone(),
        ))),
        locale: Locale::default(),
    };

    let mut total = 0;
    let mut cursor = None;
    for page in 1..=2 {
        let result = provider
            .fetch_page(&session, &FeedSource::ForYou, cursor.as_ref())
            .await
            .map_err(|e| format!("page {page}: {e}"))?;
        for item in &result.items {
            println!(
                "  @{} {:?} {} variants={}",
                item.author.handle,
                item.caption.chars().take(50).collect::<String>(),
                item.stats.views.unwrap_or_default(),
                match &item.media {
                    doomscroll_core::model::Media::Video { variants } => variants.len(),
                    _ => 0,
                }
            );
        }
        total += result.items.len();
        cursor = result.next;
        if cursor.is_none() {
            break;
        }
    }

    let cookies = bridge
        .cookies(&session_id, &origin)
        .await
        .map_err(|e| e.to_string())?;
    let mut names: Vec<_> = cookies.iter().map(|c| c.name.as_str()).collect();
    names.sort_unstable();
    println!("{total} items; cookies: {names:?}");
    bridge.close(&session_id);
    if total == 0 {
        return Err("the feed was empty".into());
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_webbridge::init())
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let code = match smoke(handle.clone()).await {
                    Ok(()) => 0,
                    Err(error) => {
                        eprintln!("bridge smoke test failed: {error}");
                        1
                    }
                };
                handle.exit(code);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the smoke test");
}
