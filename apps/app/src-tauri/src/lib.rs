//! Doomscroll application entry point shared by the desktop and mobile builds.

pub mod backend;
pub mod bridge;
mod commands;
pub mod embed;
pub mod error;
mod present;
pub mod sessions;
mod updates;
pub mod window;

use std::sync::Arc;

use doomscroll_core::storage::{AppSettings, Database};
use doomscroll_media::{MediaProxy, ProxyConfig};
use http::{Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::backend::{Backend, Events, cache_capacity};
use crate::sessions::{BridgeSessions, locale};

/// The window the UI runs in. Only it may load proxied media.
pub(crate) const MAIN_WINDOW: &str = "main";

/// Emitted when accounts were added, removed or changed status.
pub const ACCOUNTS_CHANGED: &str = "accounts-changed";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        // Must be registered first: a second launch hands over to the
        // running instance before anything else starts.
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                focus_main_window(app);
            }))
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    // Hidden provider pages and sign-in windows are transient.
                    .with_filter(|label| label == MAIN_WINDOW)
                    // The title bar setting decides the decorations.
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::all()
                            - tauri_plugin_window_state::StateFlags::DECORATIONS,
                    )
                    .build(),
            );
        if updates::supported(updates::configured_pubkey(context.config())) {
            builder = builder
                .plugin(tauri_plugin_updater::Builder::new().build())
                .manage(updates::Pending::default());
        }
    }

    builder
        .plugin(log_plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_webbridge::init())
        .register_asynchronous_uri_scheme_protocol(doomscroll_media::SCHEME, serve_media)
        .setup(|app| {
            let (backend, settings) = open_backend(app.handle())?;
            app.manage(backend);
            window::create_main_window(app, settings.title_bar)?;
            let embed = embed::EmbedServer::start(embed::source(app.handle()))?;
            tracing::info!(url = %embed.page_url(), "serving the YouTube embed page");
            app.manage(embed);
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = handle.state::<Backend>().prune_history().await {
                    tracing::warn!(%error, "could not prune the watch history");
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::providers,
            commands::open_in_browser,
            commands::embed_page_url,
            commands::boards_list,
            commands::board_create,
            commands::board_update,
            commands::board_delete,
            commands::boards_reorder,
            commands::feed_add,
            commands::feed_update,
            commands::feed_remove,
            commands::feeds_reorder,
            commands::feed_next,
            commands::feed_reset_session,
            commands::feed_show_check,
            commands::media_prefetch,
            commands::media_cache_clear,
            commands::watch_record,
            commands::library_save,
            commands::library_unsave,
            commands::library_list,
            commands::history_list,
            commands::history_delete,
            commands::history_clear,
            commands::collections_list,
            commands::collection_create,
            commands::collection_rename,
            commands::collection_delete,
            commands::accounts_list,
            commands::account_sign_in,
            commands::account_reauthenticate,
            commands::account_rename,
            commands::account_remove,
            commands::settings_get,
            commands::settings_save,
            commands::filters_list,
            commands::filter_add,
            commands::filter_remove,
            commands::usage_record,
            commands::usage_stats,
            commands::usage_today,
            commands::data_wipe,
            updates::update_check,
            updates::update_install,
            updates::app_restart,
            window::window_chrome,
            window::window_system_menu,
        ])
        .run(context)
        .expect("error while running the Doomscroll application");
}

/// Opens the database and media cache and assembles the backend. Also
/// returns the settings it was opened with.
fn open_backend<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<(Backend, AppSettings), Box<dyn std::error::Error>> {
    let data_dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&data_dir)?;
    let db = Database::open(data_dir.join("doomscroll.db"))?;
    let settings = db.settings()?;

    let config = ProxyConfig {
        cache_capacity: cache_capacity(&settings),
        ..ProxyConfig::new(app.path().app_cache_dir()?.join("media"))
    };
    let media = tauri::async_runtime::block_on(MediaProxy::open(config))?;
    let sessions = BridgeSessions::new(app.clone(), locale(settings.language.as_deref()));

    let backend = Backend::new(
        Arc::new(db),
        doomscroll_providers::all(),
        Arc::new(sessions),
        Arc::new(media),
        Arc::new(TauriEvents(app.clone())),
    )?;
    Ok((backend, settings))
}

/// Answers `dsmedia:` requests from the media proxy.
fn serve_media<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: http::Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    // Provider pages run in hidden webviews of the same app; they must not
    // reach the proxy, even with a guessed token.
    if context.webview_label() != MAIN_WINDOW {
        responder.respond(status_response(StatusCode::FORBIDDEN));
        return;
    }
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        let response = match app.try_state::<Backend>() {
            Some(backend) => backend.media().handle(&request).await,
            None => status_response(StatusCode::SERVICE_UNAVAILABLE),
        };
        responder.respond(response);
    });
}

fn status_response(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

fn log_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

    let level = if cfg!(debug_assertions) {
        log::LevelFilter::Debug
    } else {
        log::LevelFilter::Info
    };
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::LogDir { file_name: None }),
        ])
        .level(level)
        // Network internals are noisy and may print URLs with signatures.
        .level_for("hyper", log::LevelFilter::Warn)
        .level_for("hyper_util", log::LevelFilter::Warn)
        .level_for("reqwest", log::LevelFilter::Warn)
        .level_for("rustls", log::LevelFilter::Warn)
        .level_for("cookie_store", log::LevelFilter::Warn)
        .max_file_size(2 * 1024 * 1024)
        .rotation_strategy(RotationStrategy::KeepSome(3))
        .build()
}

#[cfg(desktop)]
fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Delivers backend notifications to the UI as Tauri events.
struct TauriEvents<R: Runtime>(AppHandle<R>);

impl<R: Runtime> Events for TauriEvents<R> {
    fn accounts_changed(&self) {
        if let Err(error) = self.0.emit_to(MAIN_WINDOW, ACCOUNTS_CHANGED, ()) {
            tracing::warn!(%error, "could not notify the UI");
        }
    }
}
