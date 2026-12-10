//! Desktop implementation: hidden `WebviewWindow`s that answer over IPC.
//!
//! A request is evaluated in the page with [`WebviewWindow::eval`]. The page
//! reports the result through the plugin's `respond` command, which only
//! bridge webviews on their session's origins may call (granted at runtime
//! through a capability) and which must echo a per-request nonce.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tauri::ipc::CapabilityBuilder;
use tauri::plugin::PluginApi;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::oneshot;
use url::Url;
use uuid::Uuid;

use crate::error::{Error, Result};
use crate::models::{
    Cookie, FetchRequest, FetchResponse, LoginOptions, LoginOutcome, Profile, ScriptResult,
    SessionId, SessionOptions, has_session,
};
use crate::{LABEL_PREFIX, script};

/// Window labels of sign-in windows start with this.
const LOGIN_LABEL_PREFIX: &str = "webbridge-login-";

/// How often a login window's cookies are checked.
const LOGIN_POLL: Duration = Duration::from_secs(1);

pub fn init<R: Runtime, C: serde::de::DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> WebBridge<R> {
    WebBridge {
        app: app.clone(),
        state: Arc::new(Mutex::new(State::default())),
    }
}

struct Pending {
    session: SessionId,
    nonce: String,
    reply: oneshot::Sender<ScriptResult>,
}

#[derive(Default)]
struct State {
    sessions: HashMap<SessionId, Profile>,
    pending: HashMap<Uuid, Pending>,
    /// Sessions shown to the user, each with the `reveal` call waiting for
    /// the window to be closed.
    revealed: HashMap<SessionId, oneshot::Sender<()>>,
    /// Host sets that already have a `respond` capability.
    granted: HashSet<Vec<String>>,
}

/// Access to hidden bridge sessions and login windows.
pub struct WebBridge<R: Runtime> {
    app: AppHandle<R>,
    state: Arc<Mutex<State>>,
}

impl<R: Runtime> std::fmt::Debug for WebBridge<R> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WebBridge").finish_non_exhaustive()
    }
}

impl<R: Runtime> WebBridge<R> {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        // No code panics while holding the lock, but stay usable if it did.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Opens a hidden session and waits until its page has loaded.
    pub async fn open(&self, options: SessionOptions) -> Result<SessionId> {
        if !options.allows(&options.url) {
            return Err(Error::NotAllowed(format!(
                "{} is outside the session's hosts",
                options.url
            )));
        }
        self.grant_respond(&options.allowed_hosts)?;

        let id = SessionId::new();
        let (loaded_tx, loaded_rx) = oneshot::channel::<()>();
        let loaded_tx: Signal = Mutex::new(Some(loaded_tx));
        let navigation = options.clone();
        let page_load = options.clone();

        let builder = WebviewWindowBuilder::new(
            &self.app,
            id.as_str(),
            WebviewUrl::External(options.url.clone()),
        )
        .title("Doomscroll page bridge")
        .inner_size(1280.0, 800.0)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .devtools(cfg!(debug_assertions))
        .on_navigation(move |url| {
            let allowed =
                navigation.allows(url) || matches!(url.scheme(), "about" | "blob" | "data");
            if !allowed {
                tracing::debug!(host = url.host_str(), "blocked bridge navigation");
            }
            allowed
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_page_load(move |_, payload| {
            if payload.event() == PageLoadEvent::Finished && page_load.allows(payload.url()) {
                fire(&loaded_tx);
            }
        });
        let builder = self.apply_profile(builder, options.profile)?;
        let builder = match &options.user_agent {
            Some(user_agent) => builder.user_agent(user_agent),
            None => builder,
        };
        let window = builder.build()?;

        self.state().sessions.insert(id.clone(), options.profile);
        let state = Arc::clone(&self.state);
        let app = self.app.clone();
        let closed_id = id.clone();
        window.on_window_event(move |event| match event {
            // Only a revealed page can be closed by the user, and closing it
            // just hides it again: the session lives on.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                conceal(&app, &state, &closed_id);
            }
            WindowEvent::Destroyed => forget_session(&state, &closed_id),
            _ => {}
        });

        match tokio::time::timeout(options.load_timeout, loaded_rx).await {
            Ok(Ok(())) => Ok(id),
            Ok(Err(_)) => {
                self.close(&id);
                Err(Error::SessionClosed)
            }
            Err(_) => {
                self.close(&id);
                Err(Error::LoadTimeout(options.load_timeout))
            }
        }
    }

    /// Runs `request` in the session's page and waits up to `timeout`.
    pub async fn fetch(
        &self,
        session: &SessionId,
        request: FetchRequest,
        prepare: Option<&str>,
        timeout: Duration,
    ) -> Result<FetchResponse> {
        self.evaluate(session, &script::invocation(&request, prepare), timeout)
            .await?
            .into_result()
    }

    /// Calls `function`, the source of one JavaScript function without
    /// arguments (possibly async), in the session's page and returns what
    /// it returns as `T`. A thrown error becomes [`Error::Script`].
    pub async fn run<T: serde::de::DeserializeOwned>(
        &self,
        session: &SessionId,
        function: &str,
        timeout: Duration,
    ) -> Result<T> {
        self.evaluate(session, &script::call(function), timeout)
            .await?
            .into_result()
    }

    /// The user agent the session's webview really sends.
    pub async fn user_agent(&self, session: &SessionId) -> Result<String> {
        self.evaluate(session, script::USER_AGENT, Duration::from_secs(10))
            .await?
            .into_result()
    }

    /// Evaluates `expression`, which must resolve to a [`ScriptResult`]
    /// object, and waits up to `timeout` for the page's answer.
    async fn evaluate(
        &self,
        session: &SessionId,
        expression: &str,
        timeout: Duration,
    ) -> Result<ScriptResult> {
        let window = self.window(session)?;
        let request_id = Uuid::new_v4();
        let nonce = Uuid::new_v4().simple().to_string();
        let (reply, answer) = oneshot::channel();
        self.state().pending.insert(
            request_id,
            Pending {
                session: session.clone(),
                nonce: nonce.clone(),
                reply,
            },
        );

        let respond = serde_json::json!({ "id": request_id, "nonce": nonce });
        let script = format!(
            "({expression}).then((result) => window.__TAURI_INTERNALS__.invoke('plugin:webbridge|respond', {{ ...{respond}, result }})).catch(() => {{}});"
        );
        if let Err(error) = window.eval(script) {
            self.state().pending.remove(&request_id);
            return Err(error.into());
        }

        let outcome = tokio::time::timeout(timeout, answer).await;
        self.state().pending.remove(&request_id);
        match outcome {
            Ok(Ok(result)) => Ok(result),
            Ok(Err(_)) => Err(Error::SessionClosed),
            Err(_) => Err(Error::Timeout(timeout)),
        }
    }

    /// Delivers a page's answer; called by the `respond` command.
    pub(crate) fn respond(
        &self,
        webview_label: &str,
        request_id: Uuid,
        nonce: &str,
        result: ScriptResult,
    ) -> Result<()> {
        let mut state = self.state();
        let matches = state.pending.get(&request_id).is_some_and(|pending| {
            pending.session.as_str() == webview_label && constant_time_eq(&pending.nonce, nonce)
        });
        if !matches {
            return Err(Error::NotAllowed("unknown request".into()));
        }
        if let Some(pending) = state.pending.remove(&request_id) {
            // The caller may have timed out and dropped the receiver.
            let _ = pending.reply.send(result);
        }
        Ok(())
    }

    /// All cookies the session's profile would send to `url`.
    pub async fn cookies(&self, session: &SessionId, url: &Url) -> Result<Vec<Cookie>> {
        read_cookies(self.window(session)?, url.clone()).await
    }

    /// Shows a session's page in a normal window, titled `title`, so the
    /// user can deal with what it shows (for example a check that they are
    /// human). Returns once they close the window, which only hides the
    /// page again, or once the session ends.
    pub async fn reveal(&self, session: &SessionId, title: &str) -> Result<()> {
        let window = self.window(session)?;
        let (closed_tx, closed_rx) = oneshot::channel();
        // A second reveal of the same page takes over; the first returns.
        self.state().revealed.insert(session.clone(), closed_tx);
        let shown = (|| {
            window.set_title(title)?;
            window.set_skip_taskbar(false)?;
            window.center()?;
            window.show()?;
            window.unminimize()?;
            window.set_focus()
        })();
        if let Err(error) = shown {
            conceal(&self.app, &self.state, session);
            return Err(error.into());
        }
        // An error means the session ended while shown; either way it is over.
        let _ = closed_rx.await;
        Ok(())
    }

    /// Closes a session. Pending requests fail with [`Error::SessionClosed`].
    pub fn close(&self, session: &SessionId) {
        if let Some(window) = self.app.get_webview_window(session.as_str())
            && let Err(error) = window.destroy()
        {
            tracing::warn!(%error, "could not close a bridge window");
        }
        forget_session(&self.state, session);
    }

    /// Shows the provider's sign-in page until the session cookies appear
    /// or the user closes the window.
    pub async fn login(&self, options: LoginOptions) -> Result<LoginOutcome> {
        if !matches!(options.profile, Profile::Persistent { .. }) {
            return Err(Error::NotAllowed(
                "sign-in needs a persistent profile".into(),
            ));
        }
        let label = format!("{LOGIN_LABEL_PREFIX}{}", Uuid::new_v4().simple());
        let builder =
            WebviewWindowBuilder::new(&self.app, &label, WebviewUrl::External(options.url.clone()))
                .title(&options.title)
                .inner_size(480.0, 760.0)
                .min_inner_size(360.0, 560.0)
                .center()
                .focused(true)
                .on_download(|_, _| false);
        let builder = self.apply_profile(builder, options.profile)?;
        let builder = match &options.user_agent {
            Some(user_agent) => builder.user_agent(user_agent),
            None => builder,
        };
        let window = builder.build()?;

        let (closed_tx, mut closed_rx) = oneshot::channel::<()>();
        let closed_tx: Signal = Mutex::new(Some(closed_tx));
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                fire(&closed_tx);
            }
        });

        loop {
            tokio::select! {
                _ = &mut closed_rx => return Ok(LoginOutcome::Cancelled),
                () = tokio::time::sleep(LOGIN_POLL) => {
                    let cookies = match read_cookies(window.clone(), options.cookie_url.clone()).await {
                        Ok(cookies) => cookies,
                        // The window was closed between the tick and the read.
                        Err(_) if closed_rx.try_recv().is_ok() => return Ok(LoginOutcome::Cancelled),
                        Err(error) => return Err(error),
                    };
                    if has_session(&cookies, &options.session_cookies) {
                        if let Err(error) = window.destroy() {
                            tracing::warn!(%error, "could not close the sign-in window");
                        }
                        return Ok(LoginOutcome::SignedIn { cookies });
                    }
                }
            }
        }
    }

    /// Deletes a persistent profile's cookies and storage. Sessions using
    /// it are closed first.
    pub async fn clear_profile(&self, id: Uuid) -> Result<()> {
        let profile = Profile::Persistent { id };
        let sessions: Vec<SessionId> = self
            .state()
            .sessions
            .iter()
            .filter(|(_, p)| **p == profile)
            .map(|(session, _)| session.clone())
            .collect();
        for session in &sessions {
            self.close(session);
        }
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            self.app.remove_profile(id.into_bytes()).await?;
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let dir = self.profile_dir(id)?;
            match tokio::fs::remove_dir_all(&dir).await {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into());
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn window(&self, session: &SessionId) -> Result<WebviewWindow<R>> {
        self.app
            .get_webview_window(session.as_str())
            .ok_or(Error::SessionClosed)
    }

    /// Lets bridge webviews on `hosts` call `respond`, once per host set.
    fn grant_respond(&self, hosts: &[String]) -> Result<()> {
        let mut key: Vec<String> = hosts.iter().map(|h| h.to_ascii_lowercase()).collect();
        key.sort();
        key.dedup();
        if key.is_empty() {
            return Err(Error::NotAllowed(
                "a session needs at least one host".into(),
            ));
        }
        let mut state = self.state();
        if state.granted.contains(&key) {
            return Ok(());
        }
        let mut capability =
            CapabilityBuilder::new(format!("webbridge-respond-{}", state.granted.len()))
                .local(false)
                .webviews([format!("{LABEL_PREFIX}*")])
                .permission("webbridge:allow-respond");
        for host in &key {
            capability = capability
                .remote(format!("https://{host}/*"))
                .remote(format!("https://*.{host}/*"));
        }
        self.app.add_capability(capability)?;
        state.granted.insert(key);
        Ok(())
    }

    /// Points `builder` at the storage `profile` stands for.
    #[cfg_attr(
        any(target_os = "macos", target_os = "windows"),
        expect(
            clippy::unused_self,
            clippy::unnecessary_wraps,
            reason = "only the profile directory used elsewhere needs the app and can fail"
        )
    )]
    fn apply_profile<'a>(
        &self,
        builder: WebviewWindowBuilder<'a, R, AppHandle<R>>,
        profile: Profile,
    ) -> Result<WebviewWindowBuilder<'a, R, AppHandle<R>>> {
        Ok(match profile {
            Profile::Ephemeral => builder.incognito(true),
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            Profile::Persistent { id } => builder.profile_identifier(id.into_bytes()),
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            Profile::Persistent { id } => builder.data_directory(self.profile_dir(id)?),
        })
    }

    /// Where a persistent profile lives on platforms without profile ids.
    #[cfg_attr(
        any(target_os = "macos", target_os = "windows"),
        expect(dead_code, reason = "profiles are managed by the webview there")
    )]
    fn profile_dir(&self, id: Uuid) -> Result<PathBuf> {
        Ok(self
            .app
            .path()
            .app_local_data_dir()?
            .join("webbridge")
            .join(id.simple().to_string()))
    }
}

/// A one-time signal that event handlers (which are `Fn`) can fire.
type Signal = Mutex<Option<oneshot::Sender<()>>>;

/// Fires `signal` the first time; later calls do nothing.
fn fire(signal: &Signal) {
    if let Some(tx) = signal.lock().unwrap_or_else(PoisonError::into_inner).take() {
        // The receiver is gone if the waiting call already gave up.
        let _ = tx.send(());
    }
}

/// Hides a revealed session's page again and wakes its `reveal` call.
fn conceal<R: Runtime>(app: &AppHandle<R>, state: &Mutex<State>, session: &SessionId) {
    if let Some(window) = app.get_webview_window(session.as_str()) {
        let hidden = window.hide().and_then(|()| window.set_skip_taskbar(true));
        if let Err(error) = hidden {
            tracing::warn!(%error, "could not hide a bridge page");
        }
    }
    let waiting = state
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .revealed
        .remove(session);
    if let Some(closed) = waiting {
        // The `reveal` call may be gone already.
        let _ = closed.send(());
    }
}

/// Removes a session and fails its pending requests.
fn forget_session(state: &Mutex<State>, session: &SessionId) {
    let mut state = state.lock().unwrap_or_else(PoisonError::into_inner);
    state.sessions.remove(session);
    // Dropping the sender ends a `reveal` that is waiting.
    state.revealed.remove(session);
    // Dropping the senders wakes the waiting `fetch` calls.
    state
        .pending
        .retain(|_, pending| &pending.session != session);
}

async fn read_cookies<R: Runtime>(window: WebviewWindow<R>, url: Url) -> Result<Vec<Cookie>> {
    // Reading cookies blocks on the webview; WebView2 even deadlocks when it
    // happens on the event loop thread, so use a blocking worker.
    let cookies = tauri::async_runtime::spawn_blocking(move || window.cookies_for_url(url))
        .await
        .map_err(|error| Error::Script(error.to_string()))??;
    Ok(cookies
        .into_iter()
        .map(|cookie| Cookie {
            name: cookie.name().to_owned(),
            value: cookie.value().to_owned(),
            domain: cookie.domain().map(str::to_owned),
            path: cookie.path().map(str::to_owned),
            secure: cookie.secure().unwrap_or(false),
            http_only: cookie.http_only().unwrap_or(false),
            expires: cookie
                .expires_datetime()
                .map(tauri::webview::cookie::time::OffsetDateTime::unix_timestamp),
        })
        .collect())
}

/// Compares secrets without leaking their common prefix through timing.
fn constant_time_eq(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

#[cfg(test)]
mod tests {
    use super::constant_time_eq;

    #[test]
    fn compares_nonces() {
        assert!(constant_time_eq("abc", "abc"));
        assert!(!constant_time_eq("abc", "abd"));
        assert!(!constant_time_eq("abc", "abcd"));
    }
}
