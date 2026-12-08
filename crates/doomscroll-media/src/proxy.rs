//! Answers media requests from the app's webviews.

use std::collections::HashMap;
use std::num::NonZeroUsize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, Weak};

use http::header::{self, HeaderName, HeaderValue};
use http::{Method, Request, Response, StatusCode};
use tokio::sync::{OwnedMutexGuard, Semaphore};

use crate::cache::{DiskCache, Meta, block_length};
use crate::error::MediaError;
use crate::range::{ByteRange, ContentRange};
use crate::registry::{MediaContext, MediaKind, Registration, Registry, Source};
use crate::upstream;

const KIB: u64 = 1024;
const MIB: u64 = 1024 * KIB;

/// Tunables of a [`MediaProxy`].
#[derive(Debug, Clone)]
pub struct ProxyConfig {
    /// Where cached media is stored. The proxy owns this directory.
    pub cache_dir: PathBuf,
    /// Size limit of the disk cache in bytes.
    pub cache_capacity: u64,
    /// Unit of caching. Changing it discards the existing cache.
    pub block_size: u64,
    /// Most bytes in one range response. Media elements ask for open ranges
    /// (`bytes=0-`) and continue where a shorter answer ended, so small
    /// answers keep memory flat without hurting playback.
    pub max_response: u64,
    /// Largest resource answered in full to a request without `Range`
    /// (images, and CDNs that ignore ranges).
    pub max_full_response: u64,
    /// Most bytes requested from the CDN at once.
    pub max_fetch: u64,
    /// Bytes fetched to learn a resource's length on first use. Smaller
    /// means a faster first frame.
    pub first_fetch: u64,
    /// How many media links are remembered.
    pub tokens: NonZeroUsize,
    /// How many prefetches may download at the same time.
    pub prefetch_concurrency: usize,
}

impl ProxyConfig {
    pub fn new(cache_dir: PathBuf) -> Self {
        Self {
            cache_dir,
            cache_capacity: 512 * MIB,
            block_size: 256 * KIB,
            max_response: 2 * MIB,
            max_full_response: 32 * MIB,
            max_fetch: 4 * MIB,
            first_fetch: MIB,
            tokens: NonZeroUsize::new(4096).unwrap_or(NonZeroUsize::MIN),
            prefetch_concurrency: 4,
        }
    }

    /// Blocks covering `bytes`, at least one.
    fn blocks(&self, bytes: u64) -> u64 {
        (bytes / self.block_size).max(1)
    }
}

/// Serves provider media to the app under opaque tokens.
///
/// The proxy exists because the app's webviews cannot load CDN media
/// directly: CDNs check cookies, `Referer` and user agents, and media must
/// keep playing smoothly while several feeds scroll. It answers HTTP range
/// requests from a block cache on disk, fetching missing blocks from the
/// CDN once even when many requests want them at the same time.
///
/// Only URLs registered through [`MediaProxy::register`] can be served, and
/// only from hosts the provider's [`MediaPolicy`](doomscroll_core::provider::MediaPolicy)
/// allows. Responses are limited to media content types and carry headers
/// that stop webviews from interpreting them as documents.
#[derive(Debug)]
pub struct MediaProxy {
    registry: Registry,
    cache: DiskCache,
    locks: KeyLocks,
    prefetches: Semaphore,
    config: ProxyConfig,
}

impl MediaProxy {
    /// Opens the proxy and its cache.
    ///
    /// # Panics
    ///
    /// If `config.block_size` is zero.
    pub async fn open(mut config: ProxyConfig) -> std::io::Result<Self> {
        config.max_response = config.max_response.max(1);
        let cache = DiskCache::open(
            config.cache_dir.clone(),
            config.cache_capacity,
            config.block_size,
        )
        .await?;
        Ok(Self {
            registry: Registry::new(config.tokens),
            cache,
            locks: KeyLocks::default(),
            prefetches: Semaphore::new(config.prefetch_concurrency.max(1)),
            config,
        })
    }

    /// Makes `url` available and returns its token for [`media_url`](crate::media_url).
    ///
    /// `cache_key` must identify the exact bytes behind the URL, independent
    /// of the URL's expiring signature; registering a fresh URL under the
    /// same key keeps the token and the cache. `mode` decides whether a
    /// registered source is replaced.
    pub fn register(
        &self,
        url: &str,
        kind: MediaKind,
        cache_key: &str,
        context: &Arc<MediaContext>,
        mode: Registration,
    ) -> Result<String, MediaError> {
        self.registry.register(url, kind, cache_key, context, mode)
    }

    /// Answers a request for `<scheme>://<host>/<token>`.
    pub async fn handle(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        let head = match *request.method() {
            Method::GET => false,
            Method::HEAD => true,
            _ => {
                return response(
                    StatusCode::METHOD_NOT_ALLOWED,
                    vec![(header::ALLOW, HeaderValue::from_static("GET, HEAD"))],
                    Vec::new(),
                );
            }
        };
        match self.serve(request, head).await {
            Ok(response) => response,
            Err(error) => {
                match &error {
                    MediaError::Upstream(_) | MediaError::Cache(_) => {
                        tracing::warn!(%error, "media request failed");
                    }
                    _ => tracing::debug!(%error, "media request refused"),
                }
                error_response(&error)
            }
        }
    }

    /// Downloads the first `bytes` of the media behind `token` into the
    /// cache, so it starts without waiting for the network.
    pub async fn prefetch(&self, token: &str, bytes: u64) -> Result<(), MediaError> {
        let source = self.registry.get(token).ok_or(MediaError::UnknownToken)?;
        let Ok(_permit) = self.prefetches.acquire().await else {
            return Ok(());
        };
        let meta = self.meta(&source, 0).await?;
        let Some(last_byte) = bytes.min(meta.length).checked_sub(1) else {
            return Ok(());
        };
        let last = last_byte / self.config.block_size;
        let mut index = 0;
        while index <= last {
            if self.cache.has_block(&source.cache_key, index) {
                index += 1;
            } else {
                index += self.fill(&source, &meta, index, last).await?.len() as u64;
            }
        }
        Ok(())
    }

    /// Bytes stored in the disk cache.
    pub fn cache_size(&self) -> u64 {
        self.cache.size()
    }

    /// Changes the disk cache's size limit, evicting at once if needed.
    pub async fn set_cache_capacity(&self, bytes: u64) {
        self.cache.set_capacity(bytes).await;
    }

    /// Empties the disk cache. Registered tokens stay valid.
    pub async fn clear_cache(&self) -> std::io::Result<()> {
        self.cache.clear().await
    }

    async fn serve(
        &self,
        request: &Request<Vec<u8>>,
        head: bool,
    ) -> Result<Response<Vec<u8>>, MediaError> {
        let token = request.uri().path().trim_start_matches('/');
        let source = self.registry.get(token).ok_or(MediaError::UnknownToken)?;
        // A malformed or unsupported Range header is ignored, as HTTP says.
        let range = request
            .headers()
            .get(header::RANGE)
            .and_then(|value| value.to_str().ok())
            .and_then(ByteRange::parse);
        let meta = self
            .meta(&source, range.map_or(0, ByteRange::start_hint))
            .await?;

        let (status, start, end) = match range {
            Some(range) => {
                let (start, end) =
                    range
                        .resolve(meta.length)
                        .ok_or(MediaError::RangeNotSatisfiable {
                            length: meta.length,
                        })?;
                let end = end.min(start + self.config.max_response - 1);
                (StatusCode::PARTIAL_CONTENT, start, end)
            }
            None if meta.length > self.config.max_full_response => {
                return Err(MediaError::TooLarge);
            }
            None => (StatusCode::OK, 0, meta.length - 1),
        };

        let body = if head {
            Vec::new()
        } else {
            self.read(&source, &meta, start, end).await?
        };
        let content_type = content_type(source.kind, meta.content_type.as_deref());
        let mut headers = vec![
            (
                header::CONTENT_TYPE,
                HeaderValue::from_str(&content_type)
                    .unwrap_or_else(|_| HeaderValue::from_static(source.kind.fallback_type())),
            ),
            (header::ACCEPT_RANGES, HeaderValue::from_static("bytes")),
            (header::CONTENT_LENGTH, HeaderValue::from(end - start + 1)),
        ];
        if status == StatusCode::PARTIAL_CONTENT {
            headers.push(header_value(
                header::CONTENT_RANGE,
                &ContentRange::header(start, end, meta.length),
            ));
        }
        Ok(response(status, headers, body))
    }

    /// The resource's length and type, fetching its first blocks (from
    /// around `hint`) if it was never seen.
    async fn meta(&self, source: &Source, hint: u64) -> Result<Meta, MediaError> {
        let key = &source.cache_key;
        if let Some(meta) = self.cache.meta(key) {
            return Ok(meta);
        }
        let _guard = self.locks.lock(key).await;
        if let Some(meta) = self.cache.meta(key) {
            return Ok(meta);
        }
        let first = hint / self.config.block_size;
        let last = first + self.config.blocks(self.config.first_fetch) - 1;
        match self.fetch_run(source, None, first, last).await {
            Ok((meta, _)) => Ok(meta),
            // The hint was past the end, but now the length is known.
            Err(MediaError::RangeNotSatisfiable { length }) if length > 0 => {
                let meta = Meta {
                    length,
                    content_type: None,
                };
                self.store_meta(source, meta.clone()).await;
                Ok(meta)
            }
            Err(error) => Err(error),
        }
    }

    /// Bytes `start..=end`, from the cache where possible.
    async fn read(
        &self,
        source: &Source,
        meta: &Meta,
        start: u64,
        end: u64,
    ) -> Result<Vec<u8>, MediaError> {
        let block_size = self.config.block_size;
        let last = end / block_size;
        let mut body = Vec::with_capacity(usize::try_from(end - start + 1).unwrap_or(0));
        let mut index = start / block_size;
        while index <= last {
            let blocks = match self.cache.read_block(&source.cache_key, index).await {
                Some(block) => vec![block],
                None => self.fill(source, meta, index, last).await?,
            };
            for block in blocks {
                if index > last {
                    break;
                }
                append_overlap(&mut body, index * block_size, &block, start, end);
                index += 1;
            }
        }
        Ok(body)
    }

    /// Fetches block `from` and the missing blocks after it, up to `last`,
    /// and returns them in order. Only one fetch per resource runs at a
    /// time; whoever waited for it finds the blocks in the cache.
    async fn fill(
        &self,
        source: &Source,
        meta: &Meta,
        from: u64,
        last: u64,
    ) -> Result<Vec<Vec<u8>>, MediaError> {
        let key = &source.cache_key;
        let _guard = self.locks.lock(key).await;
        if let Some(block) = self.cache.read_block(key, from).await {
            return Ok(vec![block]);
        }
        let limit = from + self.config.blocks(self.config.max_fetch) - 1;
        let mut to = from;
        while to < last.min(limit) && !self.cache.has_block(key, to + 1) {
            to += 1;
        }
        let (_, blocks) = self.fetch_run(source, Some(meta), from, to).await?;
        Ok(blocks)
    }

    /// Downloads blocks `from..=to` (fewer if the CDN sends fewer), stores
    /// them and returns the resource's metadata and the blocks from `from`
    /// on. Call with the resource's key lock held.
    async fn fetch_run(
        &self,
        source: &Source,
        known: Option<&Meta>,
        from: u64,
        to: u64,
    ) -> Result<(Meta, Vec<Vec<u8>>), MediaError> {
        let block_size = self.config.block_size;
        let start = from * block_size;
        let mut end = (to + 1) * block_size - 1;
        if let Some(known) = known {
            end = end.min(known.length - 1);
        }
        let fetched = upstream::fetch(source, start, end, self.config.max_full_response).await?;
        let meta = Meta {
            length: fetched.total,
            content_type: fetched.content_type,
        };
        let cached = self.cache.meta(&source.cache_key);
        if cached.as_ref() != Some(&meta) {
            self.store_meta(source, meta.clone()).await;
        }
        if known.is_some_and(|known| known.length != meta.length) {
            return Err(MediaError::Changed);
        }

        let mut blocks = Vec::new();
        let mut index = fetched.start / block_size;
        while let Some(length) = block_length(meta.length, block_size, index) {
            let Some(offset) = (index * block_size).checked_sub(fetched.start) else {
                break;
            };
            let (Ok(offset), Ok(length)) = (usize::try_from(offset), usize::try_from(length))
            else {
                break;
            };
            let Some(block) = fetched.body.get(offset..offset + length) else {
                break;
            };
            if let Err(error) = self
                .cache
                .write_block(&source.cache_key, index, block)
                .await
            {
                tracing::warn!(%error, "could not cache media");
            }
            if (from..=to).contains(&index) {
                blocks.push(block.to_vec());
            }
            index += 1;
        }
        if blocks.is_empty() {
            return Err(MediaError::Upstream(
                "the media server sent no complete block".into(),
            ));
        }
        Ok((meta, blocks))
    }

    async fn store_meta(&self, source: &Source, meta: Meta) {
        if let Err(error) = self.cache.set_meta(&source.cache_key, meta).await {
            tracing::warn!(%error, "could not cache media metadata");
        }
    }
}

/// One async lock per cache key, so a resource is never fetched twice at
/// the same time. Locks are dropped once nobody holds or waits for them.
#[derive(Debug, Default)]
struct KeyLocks(Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>);

impl KeyLocks {
    async fn lock(&self, key: &str) -> OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            if let Some(lock) = locks.get(key).and_then(Weak::upgrade) {
                lock
            } else {
                if locks.len() >= 256 {
                    locks.retain(|_, lock| lock.strong_count() > 0);
                }
                let lock = Arc::new(tokio::sync::Mutex::new(()));
                locks.insert(key.to_owned(), Arc::downgrade(&lock));
                lock
            }
        };
        lock.lock_owned().await
    }
}

/// Appends the part of `block` (which starts at `block_start`) that lies in
/// `start..=end`.
fn append_overlap(body: &mut Vec<u8>, block_start: u64, block: &[u8], start: u64, end: u64) {
    let block_end = block_start + block.len() as u64;
    let from = start.max(block_start) - block_start;
    let to = (end + 1).min(block_end).saturating_sub(block_start);
    if let (Ok(from), Ok(to)) = (usize::try_from(from), usize::try_from(to))
        && let Some(part) = block.get(from..to)
    {
        body.extend_from_slice(part);
    }
}

/// The content type to answer with: the CDN's, if it is a valid type of the
/// expected kind, otherwise the kind's default. Never anything a webview
/// would run as a document or script (SVG images can carry scripts).
pub(crate) fn content_type(kind: MediaKind, reported: Option<&str>) -> String {
    reported
        .and_then(|value| {
            let essence = value.split(';').next()?.trim().to_ascii_lowercase();
            let (top, sub) = essence.split_once('/')?;
            let valid = top == kind.top_level()
                && !sub.is_empty()
                && sub
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-+.".contains(&byte))
                && essence != "image/svg+xml";
            valid.then_some(essence)
        })
        .unwrap_or_else(|| kind.fallback_type().to_owned())
}

fn header_value(name: HeaderName, value: &str) -> (HeaderName, HeaderValue) {
    let value = HeaderValue::from_str(value).unwrap_or_else(|_| HeaderValue::from_static(""));
    (name, value)
}

/// Builds a response with the headers every proxy answer carries.
fn response(
    status: StatusCode,
    headers: Vec<(HeaderName, HeaderValue)>,
    body: Vec<u8>,
) -> Response<Vec<u8>> {
    let mut response = Response::new(body);
    *response.status_mut() = status;
    let map = response.headers_mut();
    // The webview's own HTTP cache would only duplicate the disk cache.
    map.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    map.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    // Even if a response were opened as a document, it could run nothing.
    map.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
    map.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    for (name, value) in headers {
        map.insert(name, value);
    }
    response
}

fn error_response(error: &MediaError) -> Response<Vec<u8>> {
    let mut headers = vec![(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    )];
    if let MediaError::RangeNotSatisfiable { length } = error {
        headers.push(header_value(
            header::CONTENT_RANGE,
            &format!("bytes */{length}"),
        ));
    }
    response(error.status(), headers, error.to_string().into_bytes())
}

#[cfg(test)]
mod tests;
