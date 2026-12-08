//! Which upstream URLs the proxy may serve, under which opaque tokens.

use std::num::NonZeroUsize;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use doomscroll_core::provider::MediaPolicy;
use doomscroll_net::CookieJar;
use doomscroll_net::reqwest;
use lru::LruCache;
use url::Url;

use crate::error::MediaError;

/// How one provider identity downloads media: its HTTP client (cookies,
/// user agent) and the provider's media policy.
#[derive(Debug)]
pub struct MediaContext {
    pub(crate) client: reqwest::Client,
    pub(crate) policy: MediaPolicy,
    /// Always true outside this crate's tests, which serve media over
    /// plain HTTP from a local mock server.
    https_only: bool,
}

impl MediaContext {
    /// Creates a context. `jar` is only used when the policy asks for
    /// cookies; `user_agent` should be the one the provider's page session
    /// uses, so CDN requests look like they come from the same browser.
    pub fn new(
        policy: MediaPolicy,
        jar: Option<&CookieJar>,
        user_agent: Option<&str>,
    ) -> Result<Self, MediaError> {
        Self::build(policy, jar, user_agent, true)
    }

    /// A context that also accepts `http` URLs, for tests against a local
    /// mock server.
    #[cfg(test)]
    pub(crate) fn insecure(policy: MediaPolicy, jar: Option<&CookieJar>) -> Self {
        Self::build(policy, jar, None, false).expect("a test client")
    }

    fn build(
        policy: MediaPolicy,
        jar: Option<&CookieJar>,
        user_agent: Option<&str>,
        https_only: bool,
    ) -> Result<Self, MediaError> {
        let redirect_policy = policy.clone();
        let mut builder = doomscroll_net::client_builder()
            .timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::custom(move |attempt| {
                // A CDN may redirect, but never to a host the policy does
                // not allow (that would let provider data aim the proxy at
                // arbitrary or local hosts).
                if attempt.previous().len() >= 5 {
                    attempt.error("too many redirects")
                } else if is_allowed(&redirect_policy, https_only, attempt.url()) {
                    attempt.follow()
                } else {
                    attempt.stop()
                }
            }));
        if let Some(user_agent) = user_agent {
            builder = builder.user_agent(user_agent);
        }
        if policy.send_cookies
            && let Some(jar) = jar
        {
            builder = builder.cookie_provider(jar.cookie_store());
        }
        let client = builder
            .build()
            .map_err(|error| MediaError::Upstream(error.to_string()))?;
        Ok(Self {
            client,
            policy,
            https_only,
        })
    }

    /// Whether the proxy may load `url` for this provider: HTTPS, on one of
    /// the policy's hosts.
    pub fn allows(&self, url: &Url) -> bool {
        is_allowed(&self.policy, self.https_only, url)
    }
}

fn is_allowed(policy: &MediaPolicy, https_only: bool, url: &Url) -> bool {
    let scheme_ok = match url.scheme() {
        "https" => true,
        "http" => !https_only,
        _ => false,
    };
    scheme_ok && url.host_str().is_some_and(|host| policy.allows_host(host))
}

/// What a media resource is, which decides the content types the proxy
/// will answer with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Video,
    Audio,
    Image,
}

impl MediaKind {
    /// The MIME top-level type this kind may be served as.
    pub(crate) const fn top_level(self) -> &'static str {
        match self {
            Self::Video => "video",
            Self::Audio => "audio",
            Self::Image => "image",
        }
    }

    /// Served when the CDN sends no usable type. Browsers sniff the real
    /// container or image format from the bytes.
    pub(crate) const fn fallback_type(self) -> &'static str {
        match self {
            Self::Video => "video/mp4",
            Self::Audio => "audio/mp4",
            Self::Image => "image/jpeg",
        }
    }
}

/// What [`Registry::register`] does with a key that is already registered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Registration {
    /// Use the new URL and context: the caller has a fresh link.
    Replace,
    /// Keep the registered source: the caller only has a stored, possibly
    /// expired link, or one without the account's cookies.
    KeepExisting,
}

/// A registered media resource.
#[derive(Debug, Clone)]
pub struct Source {
    pub url: Url,
    pub kind: MediaKind,
    /// Stable identity of the exact bytes behind the URL (for example
    /// `tiktok:123#<variant>`). CDN URLs expire and change; this key keeps
    /// the cache and the token. Two different encodings must never share a
    /// key.
    pub cache_key: String,
    pub context: Arc<MediaContext>,
}

struct Entry {
    token: String,
    source: Source,
}

/// Maps opaque tokens to sources, keeping the most recently used ones.
pub struct Registry {
    by_key: Mutex<LruCache<String, Entry>>,
    by_token: Mutex<LruCache<String, String>>,
}

impl std::fmt::Debug for Registry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Registry").finish_non_exhaustive()
    }
}

impl Registry {
    pub fn new(capacity: NonZeroUsize) -> Self {
        Self {
            by_key: Mutex::new(LruCache::new(capacity)),
            by_token: Mutex::new(LruCache::new(capacity)),
        }
    }

    /// Registers `url` under `cache_key` and returns its token. The same key
    /// always gets the same token while it is remembered. With
    /// [`Registration::Replace`] its URL and context are replaced, which
    /// refreshes expired CDN links; with [`Registration::KeepExisting`] a
    /// registered source stays as it is.
    pub fn register(
        &self,
        url: &str,
        kind: MediaKind,
        cache_key: &str,
        context: &Arc<MediaContext>,
        mode: Registration,
    ) -> Result<String, MediaError> {
        let url = Url::parse(url).map_err(|_| MediaError::Disallowed)?;
        if !context.allows(&url) {
            return Err(MediaError::Disallowed);
        }
        let source = Source {
            url,
            kind,
            cache_key: cache_key.to_owned(),
            context: Arc::clone(context),
        };

        // Lock order: by_key, then by_token.
        let mut by_key = self.by_key.lock().unwrap_or_else(PoisonError::into_inner);
        let mut by_token = self.by_token.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(entry) = by_key.get_mut(cache_key) {
            if mode == Registration::Replace {
                entry.source = source;
            }
            by_token.promote(&entry.token);
            return Ok(entry.token.clone());
        }
        let token = uuid::Uuid::new_v4().simple().to_string();
        if let Some((_, evicted)) = by_key.push(
            cache_key.to_owned(),
            Entry {
                token: token.clone(),
                source,
            },
        ) {
            by_token.pop(&evicted.token);
        }
        if let Some((evicted, key)) = by_token.push(token.clone(), cache_key.to_owned())
            && evicted != token
        {
            by_key.pop(&key);
        }
        Ok(token)
    }

    /// The source behind `token`, if it is still registered.
    pub fn get(&self, token: &str) -> Option<Source> {
        let mut by_key = self.by_key.lock().unwrap_or_else(PoisonError::into_inner);
        let mut by_token = self.by_token.lock().unwrap_or_else(PoisonError::into_inner);
        let key = by_token.get(token)?;
        by_key.get(key).map(|entry| entry.source.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context() -> Arc<MediaContext> {
        Arc::new(
            MediaContext::new(
                MediaPolicy {
                    allowed_hosts: vec!["cdn.example".into()],
                    referer: None,
                    send_cookies: false,
                },
                None,
                None,
            )
            .unwrap(),
        )
    }

    #[test]
    fn rejects_urls_outside_the_policy() {
        let registry = Registry::new(NonZeroUsize::new(8).unwrap());
        let ctx = context();
        assert!(
            registry
                .register(
                    "https://v1.cdn.example/a.mp4",
                    MediaKind::Video,
                    "k",
                    &ctx,
                    Registration::Replace
                )
                .is_ok()
        );
        for url in [
            "http://v1.cdn.example/a.mp4",
            "https://evil.example/a.mp4",
            "https://cdn.example.evil.example/a.mp4",
            "https://127.0.0.1/a.mp4",
            "not a url",
        ] {
            assert!(
                matches!(
                    registry.register(url, MediaKind::Video, "k2", &ctx, Registration::Replace),
                    Err(MediaError::Disallowed)
                ),
                "{url}"
            );
        }
    }

    #[test]
    fn keeps_tokens_stable_per_key_and_refreshes_urls() {
        let registry = Registry::new(NonZeroUsize::new(8).unwrap());
        let ctx = context();
        let first = registry
            .register(
                "https://cdn.example/a?sig=1",
                MediaKind::Video,
                "item#v0",
                &ctx,
                Registration::Replace,
            )
            .unwrap();
        let second = registry
            .register(
                "https://cdn.example/a?sig=2",
                MediaKind::Video,
                "item#v0",
                &ctx,
                Registration::Replace,
            )
            .unwrap();
        assert_eq!(first, second);
        assert_eq!(
            registry.get(&first).unwrap().url.as_str(),
            "https://cdn.example/a?sig=2"
        );
        let kept = registry
            .register(
                "https://cdn.example/a?sig=old",
                MediaKind::Video,
                "item#v0",
                &ctx,
                Registration::KeepExisting,
            )
            .unwrap();
        assert_eq!(kept, first);
        assert_eq!(
            registry.get(&first).unwrap().url.as_str(),
            "https://cdn.example/a?sig=2"
        );
        let other = registry
            .register(
                "https://cdn.example/b",
                MediaKind::Video,
                "item#v1",
                &ctx,
                Registration::Replace,
            )
            .unwrap();
        assert_ne!(first, other);
        assert!(registry.get("unknown").is_none());
    }

    #[test]
    fn forgets_the_least_recently_used_entries() {
        let registry = Registry::new(NonZeroUsize::new(2).unwrap());
        let ctx = context();
        let a = registry
            .register(
                "https://cdn.example/a",
                MediaKind::Video,
                "a",
                &ctx,
                Registration::Replace,
            )
            .unwrap();
        let b = registry
            .register(
                "https://cdn.example/b",
                MediaKind::Video,
                "b",
                &ctx,
                Registration::Replace,
            )
            .unwrap();
        assert!(registry.get(&a).is_some());
        let c = registry
            .register(
                "https://cdn.example/c",
                MediaKind::Video,
                "c",
                &ctx,
                Registration::Replace,
            )
            .unwrap();
        assert!(registry.get(&a).is_some());
        assert!(registry.get(&b).is_none());
        assert!(registry.get(&c).is_some());
    }
}
