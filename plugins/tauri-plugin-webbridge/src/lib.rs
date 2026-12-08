//! Hidden webview sessions that run HTTP requests inside a website's own
//! page context.
//!
//! Some sites only answer API requests that their own page scripts signed.
//! Instead of reimplementing those scripts, a bridge session loads the site
//! in a webview that is never shown and runs `fetch` inside it, so the
//! site's code attaches whatever it would attach for its own requests.
//! Responses come back as plain data; nothing of the site is displayed.
//!
//! The plugin also opens visible sign-in windows that share a persistent
//! [`Profile`] with the hidden sessions, and reads a profile's cookies so
//! that other HTTP clients can act as the same session.
//!
//! # Prepare scripts
//!
//! [`WebBridge::fetch`] accepts the JavaScript source of one (possibly
//! async) function that receives the request (`{ url, method, headers,
//! body }`) and returns the request to send. It is evaluated as
//! `(source)(request)` in the page, so a function declaration or an arrow
//! function both work. Leading comments are fine; a trailing semicolon is
//! not.
//!
//! # Platforms
//!
//! - **Desktop**: hidden `WebviewWindow`s. Profiles use the webview's
//!   profile identifiers on macOS 14+ and Windows, and a data directory per
//!   profile on Linux.
//! - **Android**: an off-screen `android.webkit.WebView`; profiles need a
//!   WebView with multi-profile support (androidx.webkit `ProfileStore`).
//! - **iOS**: an off-screen `WKWebView`; persistent profiles need iOS 17.

mod error;
mod models;
mod script;

#[cfg(desktop)]
mod commands;
#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime};

#[cfg(desktop)]
pub use crate::desktop::WebBridge;
pub use crate::error::{Error, Result};
#[cfg(mobile)]
pub use crate::mobile::WebBridge;
pub use crate::models::{
    Cookie, FetchRequest, FetchResponse, LoginOptions, LoginOutcome, Profile, SessionId,
    SessionOptions,
};

/// Window labels of hidden sessions start with this.
pub(crate) const LABEL_PREFIX: &str = "webbridge-session-";
/// Window labels of sign-in windows start with this.
pub(crate) const LOGIN_LABEL_PREFIX: &str = "webbridge-login-";

/// Access to the plugin from any [`Manager`].
pub trait WebBridgeExt<R: Runtime> {
    fn webbridge(&self) -> &WebBridge<R>;
}

impl<R: Runtime, T: Manager<R>> WebBridgeExt<R> for T {
    fn webbridge(&self) -> &WebBridge<R> {
        self.state::<WebBridge<R>>().inner()
    }
}

/// Creates the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = Builder::new("webbridge");
    #[cfg(desktop)]
    let builder = builder.invoke_handler(tauri::generate_handler![commands::respond]);
    builder
        .setup(|app, api| {
            #[cfg(desktop)]
            let bridge = desktop::init(app, api);
            #[cfg(mobile)]
            let bridge = mobile::init(app, api)?;
            app.manage(bridge);
            Ok(())
        })
        .build()
}
