use http::StatusCode;

/// Why the proxy could not serve a request.
#[derive(Debug, thiserror::Error)]
pub enum MediaError {
    #[error("unknown media token")]
    UnknownToken,
    #[error("the media URL is not allowed for this provider")]
    Disallowed,
    /// The CDN no longer serves this URL; the item must be reloaded.
    #[error("the media link expired")]
    Expired,
    /// The CDN now serves different bytes under the same cache key, so
    /// what the player already buffered no longer fits. Reloading the
    /// source starts over with the new resource.
    #[error("the media changed while it was being played")]
    Changed,
    #[error("the requested range is outside the media")]
    RangeNotSatisfiable { length: u64 },
    #[error("the media is larger than the proxy allows")]
    TooLarge,
    #[error("the media server is rate limiting requests")]
    RateLimited,
    #[error("the media server failed: {0}")]
    Upstream(String),
    #[error("media cache error: {0}")]
    Cache(#[from] std::io::Error),
}

impl MediaError {
    /// The status the proxy answers with. The player uses 410 to ask the
    /// app for a fresh link.
    pub const fn status(&self) -> StatusCode {
        match self {
            Self::UnknownToken => StatusCode::NOT_FOUND,
            Self::Disallowed => StatusCode::FORBIDDEN,
            Self::Expired => StatusCode::GONE,
            Self::Changed => StatusCode::CONFLICT,
            Self::RangeNotSatisfiable { .. } => StatusCode::RANGE_NOT_SATISFIABLE,
            Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::RateLimited => StatusCode::TOO_MANY_REQUESTS,
            Self::Upstream(_) => StatusCode::BAD_GATEWAY,
            Self::Cache(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}
