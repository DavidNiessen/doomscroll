//! Mobile implementation: native off-screen webviews (see `android/` and
//! `ios/`). The native side evaluates the same in-page fetch function and
//! resolves the plugin call with its result, so no IPC permission is needed.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::plugin::{PluginApi, PluginHandle};
use tauri::{AppHandle, Runtime};
use url::Url;
use uuid::Uuid;

use crate::error::{Error, Result};
use crate::models::{
    Cookie, FetchRequest, FetchResponse, LoginOptions, LoginOutcome, Profile, ScriptResult,
    SessionId, SessionOptions,
};
use crate::script;

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_webbridge);

pub fn init<R: Runtime, C: serde::de::DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> Result<WebBridge<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin("dev.niessen.webbridge", "WebBridgePlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_webbridge)?;
    Ok(WebBridge(handle))
}

/// Access to hidden bridge sessions and login windows.
#[derive(Debug)]
pub struct WebBridge<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenArgs<'a> {
    session: &'a SessionId,
    url: &'a Url,
    profile: Profile,
    user_agent: Option<&'a str>,
    allowed_hosts: &'a [String],
    timeout_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EvaluateArgs<'a> {
    session: &'a SessionId,
    script: String,
    timeout_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionArgs<'a> {
    session: &'a SessionId,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CookiesArgs<'a> {
    session: &'a SessionId,
    url: &'a Url,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoginArgs<'a> {
    url: &'a Url,
    profile: Profile,
    title: &'a str,
    user_agent: Option<&'a str>,
    cookie_url: &'a Url,
    session_cookies: &'a [String],
}

#[derive(Serialize)]
struct ProfileArgs {
    id: Uuid,
}

#[derive(Deserialize)]
struct CookiesResponse {
    cookies: Vec<Cookie>,
}

#[derive(Deserialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
enum LoginResponse {
    SignedIn { cookies: Vec<Cookie> },
    Cancelled,
}

/// The answer of a command that returns nothing: `{}` from Android, `null`
/// from iOS.
type Ignored = serde_json::Value;

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

impl<R: Runtime> WebBridge<R> {
    /// Opens a hidden session and waits until its page has loaded.
    pub async fn open(&self, options: SessionOptions) -> Result<SessionId> {
        if !options.allows(&options.url) {
            return Err(Error::NotAllowed(format!(
                "{} is outside the session's hosts",
                options.url
            )));
        }
        let session = SessionId::new();
        self.0
            .run_mobile_plugin_async::<Ignored>(
                "open",
                OpenArgs {
                    session: &session,
                    url: &options.url,
                    profile: options.profile,
                    user_agent: options.user_agent.as_deref(),
                    allowed_hosts: &options.allowed_hosts,
                    timeout_ms: millis(options.load_timeout),
                },
            )
            .await?;
        Ok(session)
    }

    /// Runs `request` in the session's page and waits up to `timeout`.
    pub async fn fetch(
        &self,
        session: &SessionId,
        request: FetchRequest,
        prepare: Option<&str>,
        timeout: Duration,
    ) -> Result<FetchResponse> {
        self.evaluate(session, script::invocation(&request, prepare), timeout)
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
        self.evaluate(session, script::call(function), timeout)
            .await?
            .into_result()
    }

    /// The user agent the session's webview really sends.
    pub async fn user_agent(&self, session: &SessionId) -> Result<String> {
        self.evaluate(
            session,
            script::USER_AGENT.to_owned(),
            Duration::from_secs(10),
        )
        .await?
        .into_result()
    }

    /// Evaluates `script`, which must resolve to a [`ScriptResult`] object.
    async fn evaluate(
        &self,
        session: &SessionId,
        script: String,
        timeout: Duration,
    ) -> Result<ScriptResult> {
        let call = self.0.run_mobile_plugin_async::<ScriptResult>(
            "evaluate",
            EvaluateArgs {
                session,
                script,
                timeout_ms: millis(timeout),
            },
        );
        // The native side enforces the timeout too; this guards against a
        // native call that never resolves.
        match tokio::time::timeout(timeout + Duration::from_secs(1), call).await {
            Ok(result) => Ok(result?),
            Err(_) => Err(Error::Timeout(timeout)),
        }
    }

    /// All cookies the session's profile would send to `url`.
    pub async fn cookies(&self, session: &SessionId, url: &Url) -> Result<Vec<Cookie>> {
        let response: CookiesResponse = self
            .0
            .run_mobile_plugin_async("cookies", CookiesArgs { session, url })
            .await?;
        Ok(response.cookies)
    }

    /// Showing a session's page is not available on mobile yet: the page
    /// lives in an off-screen native web view.
    pub async fn reveal(&self, _session: &SessionId, _title: &str) -> Result<()> {
        Err(Error::Unsupported("showing a bridge page".into()))
    }

    /// Closes a session. Pending requests fail.
    pub fn close(&self, session: &SessionId) {
        if let Err(error) = self
            .0
            .run_mobile_plugin::<Ignored>("close", SessionArgs { session })
        {
            tracing::warn!(%error, "could not close a bridge session");
        }
    }

    /// Shows the provider's sign-in page until the session cookies appear
    /// or the user dismisses it.
    pub async fn login(&self, options: LoginOptions) -> Result<LoginOutcome> {
        if !matches!(options.profile, Profile::Persistent { .. }) {
            return Err(Error::NotAllowed(
                "sign-in needs a persistent profile".into(),
            ));
        }
        let response: LoginResponse = self
            .0
            .run_mobile_plugin_async(
                "login",
                LoginArgs {
                    url: &options.url,
                    profile: options.profile,
                    title: &options.title,
                    user_agent: options.user_agent.as_deref(),
                    cookie_url: &options.cookie_url,
                    session_cookies: &options.session_cookies,
                },
            )
            .await?;
        Ok(match response {
            LoginResponse::SignedIn { cookies } => LoginOutcome::SignedIn { cookies },
            LoginResponse::Cancelled => LoginOutcome::Cancelled,
        })
    }

    /// Deletes a persistent profile's cookies and storage. Sessions using
    /// it are closed first.
    pub async fn clear_profile(&self, id: Uuid) -> Result<()> {
        self.0
            .run_mobile_plugin_async::<Ignored>("clearProfile", ProfileArgs { id })
            .await?;
        Ok(())
    }
}
