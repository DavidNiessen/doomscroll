//! Self-updates on desktop, from the signed builds of the GitHub releases.
//!
//! Only the release builds update themselves: they are built with
//! `DOOMSCROLL_UPDATES=1`, and `tauri.conf.json` carries the public key the
//! releases are signed with (`plugins.updater.pubkey`). A build from source
//! or a distribution's package never replaces itself with ours. The plugin
//! downloads the update and checks its signature, including the version it
//! was signed for, so an older release cannot pass for a newer one, before
//! it installs it.

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use ts_rs::TS;

#[cfg(mobile)]
use crate::error::CommandError;
use crate::error::CommandResult;

/// Emitted while an update downloads, with an [`UpdateProgress`].
pub const UPDATE_PROGRESS: &str = "update-progress";

/// A newer version than the one running.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    /// The release notes, as Markdown.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// When it was published, as RFC 3339.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
}

/// How far the download of an update got.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateProgress {
    #[ts(type = "number")]
    pub downloaded: u64,
    /// The size of the download, when the server says.
    #[ts(optional, type = "number")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
}

/// `1` in release builds, set by the release workflow at compile time.
const RELEASE_UPDATES: Option<&str> = option_env!("DOOMSCROLL_UPDATES");

/// Whether this build updates itself: a desktop release build that knows
/// the key its updates must be signed with.
pub fn supported(pubkey: Option<&str>) -> bool {
    supported_by(RELEASE_UPDATES, pubkey)
}

fn supported_by(flag: Option<&str>, pubkey: Option<&str>) -> bool {
    cfg!(desktop) && flag == Some("1") && pubkey.is_some_and(|key| !key.trim().is_empty())
}

/// The release signing key from the app's configuration, if any.
pub fn configured_pubkey(config: &tauri::Config) -> Option<&str> {
    config
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(serde_json::Value::as_str)
}

#[cfg(desktop)]
mod desktop {
    use std::sync::Mutex;

    use tauri::{AppHandle, Emitter, Manager, Runtime};
    use tauri_plugin_updater::{Update, UpdaterExt};

    use super::{UPDATE_PROGRESS, UpdateInfo, UpdateProgress};
    use crate::MAIN_WINDOW;
    use crate::error::{CommandError, CommandResult};

    /// The update found by the last check, kept until it is installed.
    #[derive(Default)]
    pub struct Pending(Mutex<Option<Update>>);

    fn failed(action: &str, error: &tauri_plugin_updater::Error) -> CommandError {
        tracing::warn!(%error, "could not {action} the update");
        CommandError::internal(format!("could not {action} the update"))
    }

    pub async fn check<R: Runtime>(app: &AppHandle<R>) -> CommandResult<Option<UpdateInfo>> {
        let updater = app.updater().map_err(|error| failed("check for", &error))?;
        let update = updater
            .check()
            .await
            .map_err(|error| failed("check for", &error))?;
        let info = update.as_ref().map(|update| UpdateInfo {
            version: update.version.clone(),
            current_version: update.current_version.clone(),
            notes: update.body.clone().filter(|notes| !notes.trim().is_empty()),
            date: update.date.and_then(|date| {
                date.format(&time::format_description::well_known::Rfc3339)
                    .ok()
            }),
        });
        *pending(app)? = update;
        Ok(info)
    }

    pub async fn install<R: Runtime>(app: &AppHandle<R>) -> CommandResult<()> {
        let update = pending(app)?
            .take()
            .ok_or_else(|| CommandError::invalid("there is no update to install"))?;
        let mut downloaded = 0_u64;
        let progress = app.clone();
        update
            .download_and_install(
                move |chunk, total| {
                    downloaded += chunk as u64;
                    let _ = progress.emit_to(
                        MAIN_WINDOW,
                        UPDATE_PROGRESS,
                        UpdateProgress { downloaded, total },
                    );
                },
                || tracing::info!("update downloaded, installing"),
            )
            .await
            .map_err(|error| failed("install", &error))
    }

    fn pending<R: Runtime>(
        app: &AppHandle<R>,
    ) -> CommandResult<std::sync::MutexGuard<'_, Option<Update>>> {
        app.try_state::<Pending>()
            .ok_or_else(|| CommandError::invalid("updates are off in this build"))?
            .inner()
            .0
            .lock()
            .map_err(|_| CommandError::internal("the update state is unusable"))
    }
}

#[cfg(desktop)]
pub use desktop::Pending;

/// Looks for a newer version, and remembers it for [`update_install`].
#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>) -> CommandResult<Option<UpdateInfo>> {
    #[cfg(desktop)]
    {
        desktop::check(&app).await
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Err(CommandError::invalid("updates come from the app store"))
    }
}

/// Downloads and installs the update the last check found, reporting
/// [`UPDATE_PROGRESS`]. On Windows the installer then closes the app; on
/// macOS and Linux it takes effect at the next start, see [`app_restart`].
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> CommandResult<()> {
    #[cfg(desktop)]
    {
        desktop::install(&app).await
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Err(CommandError::invalid("updates come from the app store"))
    }
}

/// Starts the app again, to finish an update.
#[tauri::command]
pub fn app_restart<R: Runtime>(app: AppHandle<R>) {
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_release_builds_with_a_signing_key_update() {
        const KEY: Option<&str> = Some("dW50cnVzdGVkIGNvbW1lbnQ6");
        assert_eq!(supported_by(Some("1"), KEY), cfg!(desktop));
        assert!(!supported_by(None, KEY));
        assert!(!supported_by(Some("0"), KEY));
        assert!(!supported_by(Some("1"), None));
        assert!(!supported_by(Some("1"), Some("")));
        assert!(!supported_by(Some("1"), Some("  ")));
    }

    #[test]
    fn the_key_is_read_from_the_updater_config() {
        let config: tauri::Config = serde_json::from_value(serde_json::json!({
            "identifier": "dev.example.test",
            "plugins": { "updater": { "pubkey": "KEY", "endpoints": [] } }
        }))
        .unwrap();
        assert_eq!(configured_pubkey(&config), Some("KEY"));

        let without: tauri::Config =
            serde_json::from_value(serde_json::json!({ "identifier": "dev.example.test" }))
                .unwrap();
        assert_eq!(configured_pubkey(&without), None);
    }

    #[test]
    fn the_shipped_config_signs_updates_by_version() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &config["plugins"]["updater"];
        assert_eq!(updater["requireSignedVersion"], true);
        assert_eq!(
            updater["endpoints"][0],
            "https://github.com/DavidNiessen/doomscroll/releases/latest/download/latest.json"
        );
    }
}
