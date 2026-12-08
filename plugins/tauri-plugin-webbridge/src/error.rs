use std::time::Duration;

use serde::{Serialize, Serializer};

/// Everything that can go wrong in a bridge session.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("the bridge session is closed")]
    SessionClosed,
    #[error("the page did not finish loading within {0:?}")]
    LoadTimeout(Duration),
    #[error("the page did not answer within {0:?}")]
    Timeout(Duration),
    /// The request failed inside the page (network error, CORS, script error).
    #[error("the request failed in the page: {0}")]
    Script(String),
    /// The request's prepare function threw, so the request was not sent.
    #[error("the page could not prepare the request: {0}")]
    Prepare(String),
    /// The page answered with something of an unexpected shape.
    #[error("the page returned an unexpected result: {0}")]
    InvalidResult(String),
    #[error("not allowed: {0}")]
    NotAllowed(String),
    #[error("not supported on this platform: {0}")]
    Unsupported(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
    #[cfg(mobile)]
    #[error(transparent)]
    PluginInvoke(#[from] tauri::plugin::mobile::PluginInvokeError),
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T, E = Error> = std::result::Result<T, E>;
