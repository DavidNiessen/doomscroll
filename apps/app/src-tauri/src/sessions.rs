//! Provider sessions: who requests are made as, and through what.
//!
//! A session exists per provider and identity (logged out, or one account)
//! and is created on first use. It bundles the HTTP client with the
//! identity's cookies, the hidden page bridge for providers that need one,
//! and the media proxy context that downloads the identity's media.
//!
//! Accounts keep no credentials of their own: the webview profile created
//! at sign-in is the only place their cookies live. Opening an account's
//! session reads them from that profile.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, PoisonError, RwLock};

use async_trait::async_trait;
use doomscroll_core::provider::Provider;
use doomscroll_core::storage::Account;
use doomscroll_core::transport::{Locale, PageBridge, Session, SessionIdentity};
use doomscroll_core::{AccountId, ProviderError, ProviderId};
use doomscroll_media::MediaContext;
use doomscroll_net::{CookieJar, NetHttpClient};
use tauri::{AppHandle, Runtime};
use tauri_plugin_webbridge::{Cookie, Profile, SessionId, SessionOptions, WebBridgeExt};
use tokio::sync::OnceCell;
use url::Url;

use crate::bridge::{TauriPageBridge, to_provider_error};

/// A ready session and what belongs to it.
pub struct LiveSession {
    pub session: Session,
    /// Downloads this identity's media, with its cookies and user agent.
    pub media: Arc<MediaContext>,
    /// The hidden page requests go through, for providers that need one.
    page: Option<SessionId>,
    /// Runs when the session is dropped, closing its hidden page.
    on_drop: Option<Box<dyn FnOnce() + Send + Sync>>,
}

impl LiveSession {
    pub fn new(session: Session, media: Arc<MediaContext>) -> Self {
        Self {
            session,
            media,
            page: None,
            on_drop: None,
        }
    }
}

impl fmt::Debug for LiveSession {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LiveSession")
            .field("identity", &self.session.identity)
            .finish_non_exhaustive()
    }
}

impl Drop for LiveSession {
    fn drop(&mut self) {
        if let Some(on_drop) = self.on_drop.take() {
            on_drop();
        }
    }
}

/// Provides sessions to the backend; a seam for tests.
#[async_trait]
pub trait SessionSource: Send + Sync {
    /// The session for `provider` as `account` (or logged out), created on
    /// first use.
    async fn session(
        &self,
        provider: &Arc<dyn Provider>,
        account: Option<&Account>,
    ) -> Result<Arc<LiveSession>, ProviderError>;

    /// Forgets a session so the next request creates a new one, for example
    /// after its page crashed or the account signed in again.
    fn invalidate(&self, provider: ProviderId, account: Option<AccountId>);

    /// Shows the hidden page of the open session for `provider` as
    /// `account`, so the user can solve what it shows (a check that they
    /// are human), and waits until they close it. The session keeps the
    /// page. `Ok(false)` when no page is open.
    async fn show_page(
        &self,
        provider: ProviderId,
        account: Option<AccountId>,
        title: &str,
    ) -> Result<bool, ProviderError>;

    /// Forgets every session, for example after the language changed.
    fn invalidate_all(&self);

    /// Changes the locale of sessions created from now on.
    fn set_locale(&self, locale: Locale);
}

type Key = (ProviderId, Option<AccountId>);
type Slot = Arc<OnceCell<Arc<LiveSession>>>;

/// Sessions backed by the webbridge plugin and real HTTP clients.
pub struct BridgeSessions<R: Runtime> {
    app: AppHandle<R>,
    slots: Mutex<HashMap<Key, Slot>>,
    locale: RwLock<Locale>,
}

impl<R: Runtime> fmt::Debug for BridgeSessions<R> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BridgeSessions").finish_non_exhaustive()
    }
}

impl<R: Runtime> BridgeSessions<R> {
    pub fn new(app: AppHandle<R>, locale: Locale) -> Self {
        Self {
            app,
            slots: Mutex::new(HashMap::new()),
            locale: RwLock::new(locale),
        }
    }

    fn slots(&self) -> std::sync::MutexGuard<'_, HashMap<Key, Slot>> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn create(
        &self,
        provider: &Arc<dyn Provider>,
        account: Option<&Account>,
    ) -> Result<LiveSession, ProviderError> {
        let descriptor = provider.descriptor();
        let origin = parse_url(&descriptor.origin)?;
        let jar = CookieJar::new();
        let bridge_api = self.app.webbridge();

        // Signed-in sessions always open the account's page once, to read
        // its cookies; bridged providers keep it open for their requests.
        let mut page = None;
        let mut user_agent = None;
        if descriptor.requires_bridge || account.is_some() {
            let profile = account.map_or(Profile::Ephemeral, |account| Profile::Persistent {
                id: *account.id.as_uuid(),
            });
            let id = bridge_api
                .open(SessionOptions::new(origin.clone(), profile))
                .await
                .map_err(to_provider_error)?;
            let guard = PageGuard {
                app: self.app.clone(),
                id: Some(id.clone()),
            };
            user_agent = bridge_api.user_agent(&id).await.ok();
            if account.is_some() {
                let cookie_url = parse_url(&descriptor.login.cookie_url)?;
                for url in [&origin, &cookie_url] {
                    let cookies = bridge_api
                        .cookies(&id, url)
                        .await
                        .map_err(to_provider_error)?;
                    for cookie in &cookies {
                        jar.add_set_cookie(&set_cookie(cookie), url);
                    }
                }
            }
            if descriptor.requires_bridge {
                page = Some(guard);
            }
        }

        let http = NetHttpClient::new(jar.clone())
            .map_err(|error| ProviderError::network(error.without_url().to_string()))?;
        let media = MediaContext::new(descriptor.media.clone(), Some(&jar), user_agent.as_deref())
            .map_err(|error| ProviderError::network(error.to_string()))?;
        let bridge = page
            .as_ref()
            .and_then(|page| page.id.clone())
            .map(|id| Arc::new(TauriPageBridge::new(self.app.clone(), id)) as Arc<dyn PageBridge>);
        let session = Session {
            identity: account.map_or(SessionIdentity::Guest, |account| {
                SessionIdentity::Account(account.id)
            }),
            http: Arc::new(http),
            bridge,
            locale: self
                .locale
                .read()
                .unwrap_or_else(PoisonError::into_inner)
                .clone(),
        };
        let mut live = LiveSession::new(session, Arc::new(media));
        if let Some(mut page) = page {
            let id = page.id.take();
            live.page.clone_from(&id);
            let app = self.app.clone();
            live.on_drop = Some(Box::new(move || {
                if let Some(id) = id {
                    app.webbridge().close(&id);
                }
            }));
        }
        Ok(live)
    }
}

#[async_trait]
impl<R: Runtime> SessionSource for BridgeSessions<R> {
    async fn session(
        &self,
        provider: &Arc<dyn Provider>,
        account: Option<&Account>,
    ) -> Result<Arc<LiveSession>, ProviderError> {
        let key = (provider.id(), account.map(|account| account.id));
        let slot = Arc::clone(self.slots().entry(key).or_default());
        // Concurrent callers wait for the same creation; a failed creation
        // leaves the slot empty for the next attempt.
        let live = slot
            .get_or_try_init(|| async {
                tracing::info!(provider = %key.0, signed_in = key.1.is_some(), "opening provider session");
                self.create(provider, account).await.map(Arc::new)
            })
            .await?;
        Ok(Arc::clone(live))
    }

    fn invalidate(&self, provider: ProviderId, account: Option<AccountId>) {
        self.slots().remove(&(provider, account));
    }

    async fn show_page(
        &self,
        provider: ProviderId,
        account: Option<AccountId>,
        title: &str,
    ) -> Result<bool, ProviderError> {
        // Only a session that is already open has a page worth showing.
        let live = self
            .slots()
            .get(&(provider, account))
            .and_then(|slot| slot.get().cloned());
        let Some(page) = live.as_ref().and_then(|live| live.page.clone()) else {
            return Ok(false);
        };
        self.app
            .webbridge()
            .reveal(&page, title)
            .await
            .map_err(to_provider_error)?;
        Ok(true)
    }

    fn invalidate_all(&self) {
        self.slots().clear();
    }

    fn set_locale(&self, locale: Locale) {
        *self.locale.write().unwrap_or_else(PoisonError::into_inner) = locale;
    }
}

/// Closes a hidden page unless it was handed over.
struct PageGuard<R: Runtime> {
    app: AppHandle<R>,
    id: Option<SessionId>,
}

impl<R: Runtime> Drop for PageGuard<R> {
    fn drop(&mut self) {
        if let Some(id) = self.id.take() {
            self.app.webbridge().close(&id);
        }
    }
}

fn parse_url(url: &str) -> Result<Url, ProviderError> {
    Url::parse(url).map_err(|error| ProviderError::bridge(format!("invalid provider URL: {error}")))
}

/// A cookie from the webview store in `Set-Cookie` syntax, so the HTTP
/// client's jar scopes it exactly like the webview did.
fn set_cookie(cookie: &Cookie) -> String {
    let mut value = format!("{}={}", cookie.name, cookie.value);
    if let Some(domain) = &cookie.domain {
        value.push_str("; Domain=");
        value.push_str(domain.trim_start_matches('.'));
    }
    value.push_str("; Path=");
    value.push_str(cookie.path.as_deref().unwrap_or("/"));
    if cookie.secure {
        value.push_str("; Secure");
    }
    if cookie.http_only {
        value.push_str("; HttpOnly");
    }
    value
}

/// The locale sent to providers: the app language if one is chosen,
/// otherwise the system's.
pub fn locale(language: Option<&str>) -> Locale {
    let system = sys_locale::get_locale();
    let tag = language.or(system.as_deref()).unwrap_or("en-US");
    let mut parts = tag.split(['-', '_']);
    let language = parts
        .next()
        .filter(|part| !part.is_empty())
        .unwrap_or("en")
        .to_ascii_lowercase();
    // A chosen app language has no region; take the system's.
    let region = parts
        .find(|part| part.len() == 2)
        .map(str::to_owned)
        .or_else(|| {
            system
                .as_deref()
                .and_then(|system| system.split(['-', '_']).find(|part| part.len() == 2))
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "US".into())
        .to_ascii_uppercase();
    Locale { language, region }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_webview_cookies_to_set_cookie_headers() {
        let cookie = Cookie {
            name: "sessionid".into(),
            value: "abc".into(),
            domain: Some(".instagram.com".into()),
            path: None,
            secure: true,
            http_only: true,
            expires: Some(1),
        };
        assert_eq!(
            set_cookie(&cookie),
            "sessionid=abc; Domain=instagram.com; Path=/; Secure; HttpOnly"
        );
        let host_only = Cookie {
            domain: None,
            path: Some("/api".into()),
            secure: false,
            http_only: false,
            ..cookie
        };
        assert_eq!(set_cookie(&host_only), "sessionid=abc; Path=/api");
    }

    #[test]
    fn derives_the_provider_locale() {
        let chosen = locale(Some("de"));
        assert_eq!(chosen.language, "de");
        assert_eq!(chosen.region.len(), 2);
        let full = locale(Some("pt-br"));
        assert_eq!((full.language.as_str(), full.region.as_str()), ("pt", "BR"));
    }
}
