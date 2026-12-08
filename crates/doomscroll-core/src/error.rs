//! Error types.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::source::SourceKind;

/// Why fetching from a provider failed.
///
/// Variants are deliberately coarse: the UI maps each one to a specific,
/// actionable message (sign in again, wait, report a broken provider, ...).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize, Deserialize, TS)]
#[serde(tag = "code", rename_all = "camelCase")]
#[ts(export)]
pub enum ProviderError {
    /// The source needs a signed-in account.
    #[error("this feed requires signing in")]
    AuthRequired,
    /// The stored session is no longer accepted by the provider.
    #[error("the session has expired, please sign in again")]
    SessionExpired,
    /// Too many requests; try again later.
    #[error("rate limited by the provider")]
    RateLimited {
        #[ts(optional, type = "number")]
        #[serde(
            default,
            rename = "retryAfterSecs",
            skip_serializing_if = "Option::is_none"
        )]
        retry_after_secs: Option<u64>,
    },
    /// The provider turned the request down without saying why, typically
    /// because it does not trust the session (an unsigned request or a
    /// flagged page). A fresh session often helps.
    #[error("the provider refused the request: {message}")]
    Refused { message: String },
    /// The provider wants a captcha / bot check to be solved.
    #[error("the provider asked for a verification challenge: {message}")]
    Challenge { message: String },
    /// The provider does not support this kind of feed.
    #[error("{source_kind:?} feeds are not supported by this provider")]
    Unsupported {
        #[serde(rename = "sourceKind")]
        source_kind: SourceKind,
    },
    /// A hashtag or creator does not exist.
    #[error("not found: {what}")]
    NotFound { what: String },
    /// Connection problems.
    #[error("network error: {message}")]
    Network { message: String },
    /// Unexpected HTTP status.
    #[error("unexpected HTTP status {status}")]
    Http { status: u16 },
    /// The response did not have the expected shape; most likely the
    /// provider changed its API and the adapter needs an update.
    #[error("could not understand the provider's response: {message}")]
    Parse { message: String },
    /// The headless provider session failed.
    #[error("provider session error: {message}")]
    Bridge { message: String },
}

impl ProviderError {
    pub fn parse(message: impl Into<String>) -> Self {
        Self::Parse {
            message: message.into(),
        }
    }

    pub fn network(message: impl Into<String>) -> Self {
        Self::Network {
            message: message.into(),
        }
    }

    pub fn refused(message: impl Into<String>) -> Self {
        Self::Refused {
            message: message.into(),
        }
    }

    pub fn bridge(message: impl Into<String>) -> Self {
        Self::Bridge {
            message: message.into(),
        }
    }

    /// Whether retrying the same request later can reasonably succeed.
    pub const fn is_transient(&self) -> bool {
        matches!(
            self,
            Self::RateLimited { .. }
                | Self::Refused { .. }
                | Self::Network { .. }
                | Self::Bridge { .. }
        ) || matches!(self, Self::Http { status } if *status >= 500)
    }

    /// Maps an HTTP status to the most specific error.
    pub const fn from_status(status: u16) -> Self {
        match status {
            401 => Self::SessionExpired,
            429 => Self::RateLimited {
                retry_after_secs: None,
            },
            _ => Self::Http { status },
        }
    }
}

/// Errors raised by the storage layer.
#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error(transparent)]
    Sqlite(#[from] rusqlite::Error),
    #[error(transparent)]
    Migration(#[from] rusqlite_migration::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("{0} not found")]
    NotFound(&'static str),
    #[error("invalid stored value: {0}")]
    Invalid(String),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_transient_errors() {
        assert!(ProviderError::from_status(429).is_transient());
        assert!(ProviderError::from_status(503).is_transient());
        assert!(!ProviderError::from_status(401).is_transient());
        assert!(!ProviderError::parse("x").is_transient());
        assert!(ProviderError::refused("x").is_transient());
        assert!(
            !ProviderError::Challenge {
                message: "x".into()
            }
            .is_transient()
        );
    }

    #[test]
    fn serializes_with_code_tag() {
        let json = serde_json::to_value(ProviderError::RateLimited {
            retry_after_secs: Some(30),
        })
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "code": "rateLimited", "retryAfterSecs": 30 })
        );
    }
}
