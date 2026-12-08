//! Live smoke test of the whole backend: creates a board with logged-out
//! feeds, loads a batch from each, and streams one item's media through
//! the media proxy from the real CDN.
//!
//! ```sh
//! pnpm --filter @doomscroll/app build   # the app embeds the built UI
//! cargo run -p doomscroll --example backend_smoke -- youtube tiktok
//! ```
//!
//! Providers default to `youtube`. On Linux without a display, run it under
//! `xvfb-run`. The exit code is non-zero if any feed failed. TikTok
//! withholds feed items from many datacenter networks, so run it from a
//! residential connection.

use std::sync::Arc;

use doomscroll_core::ProviderId;
use doomscroll_core::model::{FeedItem, Media};
use doomscroll_core::source::FeedSource;
use doomscroll_core::storage::{Database, FeedOptions, NewFeed};
use doomscroll_lib::backend::{Backend, Events};
use doomscroll_lib::sessions::{BridgeSessions, locale};
use doomscroll_media::{MediaProxy, ProxyConfig};
use tauri::{AppHandle, Wry};

struct NoEvents;

impl Events for NoEvents {
    fn accounts_changed(&self) {}
}

async fn smoke(app: AppHandle<Wry>, providers: Vec<ProviderId>) -> Result<(), String> {
    let dir = std::env::temp_dir().join(format!("doomscroll-smoke-{}", std::process::id()));
    let media = MediaProxy::open(ProxyConfig::new(dir.join("media")))
        .await
        .map_err(|e| e.to_string())?;
    let backend = Backend::new(
        Arc::new(Database::open_in_memory().map_err(|e| e.to_string())?),
        doomscroll_providers::all(),
        Arc::new(BridgeSessions::new(app.clone(), locale(None))),
        Arc::new(media),
        Arc::new(NoEvents),
    )
    .map_err(|e| e.to_string())?;

    let feeds = providers
        .iter()
        .map(|&provider| NewFeed {
            provider,
            source: FeedSource::ForYou,
            account_id: None,
            title: None,
            options: FeedOptions::default(),
        })
        .collect();
    let board = backend
        .create_board("Smoke".into(), None, feeds)
        .await
        .map_err(|e| e.to_string())?;

    let mut failures = 0;
    for feed in &board.feeds {
        match backend.next_batch(feed.id, 6, false).await {
            Ok(batch) if !batch.items.is_empty() => {
                println!(
                    "{}: {} items, {} hidden",
                    feed.provider,
                    batch.items.len(),
                    batch.hidden
                );
                if let Err(error) = stream_first(&backend, &batch.items).await {
                    println!("  media failed: {error}");
                    failures += 1;
                }
            }
            Ok(_) => {
                println!("{}: no items", feed.provider);
                failures += 1;
            }
            Err(error) => {
                println!("{}: {error}", feed.provider);
                failures += 1;
            }
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
    if failures > 0 {
        return Err(format!("{failures} feed(s) failed"));
    }
    Ok(())
}

/// Requests the first media of `items` through the proxy, twice: the second
/// answer must come from the cache.
async fn stream_first(backend: &Backend, items: &[FeedItem]) -> Result<(), String> {
    let url = items
        .iter()
        .find_map(|item| match &item.media {
            Media::Video { variants } if !variants.is_empty() => {
                Some(variants[0].url.as_str().to_owned())
            }
            _ => item
                .thumbnail
                .as_ref()
                .map(|image| image.url.as_str().to_owned()),
        })
        .ok_or("no item has media")?;
    let size_before = backend.media().cache_size();
    for attempt in ["network", "cache"] {
        let request = http::Request::builder()
            .uri(&url)
            .header("range", "bytes=0-")
            .body(Vec::new())
            .map_err(|e| e.to_string())?;
        let response = backend.media().handle(&request).await;
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("?");
        println!(
            "  {attempt}: {} {} bytes of {content_type}",
            response.status(),
            response.body().len()
        );
        if !response.status().is_success() || response.body().is_empty() {
            return Err(format!("status {}", response.status()));
        }
    }
    println!(
        "  cache grew by {} bytes",
        backend.media().cache_size() - size_before
    );
    Ok(())
}

fn main() {
    let providers: Vec<ProviderId> = std::env::args()
        .skip(1)
        .filter_map(|arg| arg.parse().ok())
        .collect();
    let providers = if providers.is_empty() {
        vec![ProviderId::YouTube]
    } else {
        providers
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_webbridge::init())
        .setup(move |app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let code = match smoke(handle.clone(), providers).await {
                    Ok(()) => 0,
                    Err(error) => {
                        eprintln!("backend smoke test failed: {error}");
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
