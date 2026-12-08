//! Serves the YouTube embed page on a port of 127.0.0.1.
//!
//! YouTube's player plays only inside a page on a web origin it can name
//! as the embedder. The app's own pages are on `tauri://localhost` (macOS,
//! Linux, iOS) or `http://tauri.localhost` (Windows, Android), which it
//! does not accept, so the app frames a page of its own over plain HTTP
//! on the loopback interface: the embed page (`embed/index.html`, built
//! into `dist/embed`), which drives the player with the messages in
//! `@doomscroll/embed-protocol`.
//!
//! The server answers only `GET` and `HEAD` for the page and its assets,
//! only to requests addressed to it by its own address (so a web page
//! cannot reach it through a name it rebinds to 127.0.0.1), and it is
//! reachable only from this machine. The page itself holds nothing
//! private: it is the same for everyone.

use std::convert::Infallible;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use async_trait::async_trait;
use bytes::Bytes;
use http::header::{
    ALLOW, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HOST,
    REFERRER_POLICY, X_CONTENT_TYPE_OPTIONS,
};
use http::{HeaderMap, HeaderValue, Method, Request, Response, StatusCode, Uri};
use http_body_util::{BodyExt, Empty, Full};
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use tauri::{AppHandle, Runtime};
use tokio::net::TcpListener;
use url::Url;

/// Where the page is, below the server's origin.
pub const PAGE_PATH: &str = "/embed/";

/// Consecutive failures to accept a connection after which the listening
/// socket is opened again. iOS may take a suspended app's sockets away.
const REOPEN_AFTER_FAILURES: u32 = 5;

/// How long a client may take to send a request's headers.
const HEADER_TIMEOUT: Duration = Duration::from_secs(10);

/// What the page may do beyond its defaults: no plugins, no `<base>` and
/// no forms. Scripts and frames are left to YouTube's player, which loads
/// from hosts it chooses.
const CONTENT_SECURITY: &str = "object-src 'none'; base-uri 'none'; form-action 'none'";

/// A file the server hands out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resource {
    pub body: Vec<u8>,
    pub content_type: String,
}

/// Where the page's files come from.
#[async_trait]
pub trait PageSource: Send + Sync + 'static {
    /// The file for `uri` (path and query, as requested); `None` when
    /// there is none.
    async fn get(&self, uri: &Uri) -> Option<Resource>;
}

/// The page as built into the app (`dist/embed`), the way a release runs.
#[derive(Debug)]
pub struct BuiltPage<R: Runtime>(tauri::AssetResolver<R>);

#[async_trait]
impl<R: Runtime> PageSource for BuiltPage<R> {
    async fn get(&self, uri: &Uri) -> Option<Resource> {
        let path = asset_path(uri.path())?;
        let asset = self.0.get(path)?;
        Some(Resource {
            content_type: asset.mime_type().to_owned(),
            body: asset.bytes,
        })
    }
}

/// The asset a request path names: the page's `index.html` for the page's
/// own path, a file below it otherwise. `None` for anything outside it.
fn asset_path(path: &str) -> Option<String> {
    let rest = path.strip_prefix(PAGE_PATH)?;
    if rest
        .split('/')
        .any(|segment| segment == ".." || segment == "." || segment.contains('\\'))
    {
        return None;
    }
    Some(if rest.is_empty() || rest.ends_with('/') {
        format!("{path}index.html")
    } else {
        path.to_owned()
    })
}

/// The page from Vite's dev server, while developing: what Vite serves
/// changes as the code does, and the page's modules come from all over
/// the project (`/src`, `/@vite`, `/node_modules`), so every path is
/// passed on.
#[derive(Debug)]
pub struct DevServer {
    base: Url,
    client: HttpClient,
}

/// A plain HTTP client: the dev server is local and speaks no TLS.
type HttpClient = Client<HttpConnector, Empty<Bytes>>;

/// How long the dev server may take to answer.
const DEV_SERVER_TIMEOUT: Duration = Duration::from_secs(30);

impl DevServer {
    pub fn new(base: Url) -> Self {
        Self {
            base,
            client: Client::builder(TokioExecutor::new()).build_http(),
        }
    }

    async fn fetch(&self, uri: &Uri) -> Result<Option<Resource>, Box<dyn std::error::Error>> {
        let path = uri.path_and_query().map_or("/", |path| path.as_str());
        let url: Uri = self.base.join(path)?.as_str().parse()?;
        let request = Request::get(url).body(Empty::new())?;
        let response =
            tokio::time::timeout(DEV_SERVER_TIMEOUT, self.client.request(request)).await??;
        if !response.status().is_success() {
            return Ok(None);
        }
        let content_type = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_owned();
        let body = response.into_body().collect().await?.to_bytes().to_vec();
        Ok(Some(Resource { body, content_type }))
    }
}

#[async_trait]
impl PageSource for DevServer {
    async fn get(&self, uri: &Uri) -> Option<Resource> {
        self.fetch(uri).await.unwrap_or_else(|error| {
            tracing::warn!(%error, "the dev server did not answer for the embed page");
            None
        })
    }
}

/// The source for this build: Vite's dev server under `tauri dev`, the
/// built page otherwise.
pub fn source<R: Runtime>(app: &AppHandle<R>) -> Arc<dyn PageSource> {
    if tauri::is_dev()
        && let Some(base) = app.config().build.dev_url.clone()
    {
        return Arc::new(DevServer::new(base));
    }
    Arc::new(BuiltPage(app.asset_resolver()))
}

/// The running server.
#[derive(Debug)]
pub struct EmbedServer {
    address: Arc<RwLock<SocketAddr>>,
}

impl EmbedServer {
    /// Opens a free port on 127.0.0.1 and serves `source` there until the
    /// app exits.
    pub fn start(source: Arc<dyn PageSource>) -> io::Result<Self> {
        let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        let address = Arc::new(RwLock::new(listener.local_addr()?));
        let shared = Arc::clone(&address);
        tauri::async_runtime::spawn(async move {
            match TcpListener::from_std(listener) {
                Ok(listener) => serve(listener, &shared, source).await,
                Err(error) => tracing::error!(%error, "could not serve the embed page"),
            }
        });
        Ok(Self { address })
    }

    /// The address the server listens on.
    pub fn address(&self) -> SocketAddr {
        current(&self.address)
    }

    /// Where the page is, e.g. `http://127.0.0.1:49152/embed/`.
    pub fn page_url(&self) -> Url {
        page_url(self.address())
    }
}

fn current(address: &RwLock<SocketAddr>) -> SocketAddr {
    *address
        .read()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn page_url(address: SocketAddr) -> Url {
    Url::parse(&format!("http://{address}{PAGE_PATH}")).expect("a socket address makes a URL")
}

/// Accepts connections for good. When accepting keeps failing, the socket
/// is opened again, on the same port if it is still free.
async fn serve(
    mut listener: TcpListener,
    address: &RwLock<SocketAddr>,
    source: Arc<dyn PageSource>,
) {
    let mut failures = 0;
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                failures = 0;
                let source = Arc::clone(&source);
                let host = current(address).to_string();
                tauri::async_runtime::spawn(connection(stream, host, source));
            }
            Err(error) => {
                failures += 1;
                tracing::warn!(%error, failures, "the embed page server could not accept a connection");
                if failures < REOPEN_AFTER_FAILURES {
                    tokio::time::sleep(Duration::from_millis(100 * u64::from(failures))).await;
                    continue;
                }
                // The socket may be gone, and with it its own address.
                let previous = current(address);
                drop(listener);
                listener = loop {
                    match reopen(previous).await {
                        Ok(reopened) => break reopened,
                        Err(error) => {
                            tracing::error!(%error, "could not reopen the embed page server");
                            tokio::time::sleep(Duration::from_secs(5)).await;
                        }
                    }
                };
                if let Ok(local) = listener.local_addr() {
                    *address
                        .write()
                        .unwrap_or_else(std::sync::PoisonError::into_inner) = local;
                    tracing::info!(%local, "reopened the embed page server");
                }
                failures = 0;
            }
        }
    }
}

/// A new listening socket, on `previous`'s port if it is free.
async fn reopen(previous: SocketAddr) -> io::Result<TcpListener> {
    match TcpListener::bind(previous).await {
        Ok(listener) => Ok(listener),
        Err(_) => TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await,
    }
}

async fn connection(stream: tokio::net::TcpStream, host: String, source: Arc<dyn PageSource>) {
    let service = service_fn(move |request: Request<Incoming>| {
        let source = Arc::clone(&source);
        let host = host.clone();
        async move {
            Ok::<_, Infallible>(
                answer(
                    source.as_ref(),
                    &host,
                    request.method(),
                    request.uri(),
                    request.headers(),
                )
                .await,
            )
        }
    });
    let result = hyper::server::conn::http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(HEADER_TIMEOUT)
        .serve_connection(TokioIo::new(stream), service)
        .await;
    if let Err(error) = result {
        tracing::debug!(%error, "an embed page connection ended with an error");
    }
}

/// The answer to one request to the server at `host` (`127.0.0.1:port`).
pub async fn answer(
    source: &dyn PageSource,
    host: &str,
    method: &Method,
    uri: &Uri,
    headers: &HeaderMap,
) -> Response<Full<Bytes>> {
    let addressed_here = headers
        .get(HOST)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.eq_ignore_ascii_case(host));
    if !addressed_here {
        return status(StatusCode::MISDIRECTED_REQUEST);
    }
    if method != Method::GET && method != Method::HEAD {
        let mut response = status(StatusCode::METHOD_NOT_ALLOWED);
        response
            .headers_mut()
            .insert(ALLOW, HeaderValue::from_static("GET, HEAD"));
        return response;
    }
    let Some(resource) = source.get(uri).await else {
        return status(StatusCode::NOT_FOUND);
    };
    let length = resource.body.len();
    let body = if method == Method::HEAD {
        Bytes::new()
    } else {
        Bytes::from(resource.body)
    };
    let mut response = Response::new(Full::new(body));
    let headers = response.headers_mut();
    if let Ok(content_type) = HeaderValue::from_str(&resource.content_type) {
        headers.insert(CONTENT_TYPE, content_type);
    }
    headers.insert(CONTENT_LENGTH, HeaderValue::from(length));
    // Each build brings its own page; nothing is worth keeping.
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    // YouTube's player needs to know which page embeds it.
    headers.insert(
        REFERRER_POLICY,
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(CONTENT_SECURITY),
    );
    response
}

fn status(status: StatusCode) -> Response<Full<Bytes>> {
    let mut response = Response::new(Full::new(Bytes::new()));
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests;
