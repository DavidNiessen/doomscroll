//! The error every command returns to the UI.

use doomscroll_core::{ProviderError, StorageError};
use serde::Serialize;
use ts_rs::TS;

/// Why a command failed, in a shape the UI can turn into a specific message.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum CommandError {
    /// A provider could not deliver; `error` says why.
    #[error("{error}")]
    Provider { error: ProviderError },
    /// The board, feed, account or item no longer exists.
    #[error("{what} not found")]
    NotFound { what: String },
    /// The request was rejected, for example an empty board name.
    #[error("{message}")]
    Invalid { message: String },
    /// Something failed that the user cannot fix; details are logged.
    #[error("{message}")]
    Internal { message: String },
}

impl CommandError {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::Invalid {
            message: message.into(),
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal {
            message: message.into(),
        }
    }
}

impl From<ProviderError> for CommandError {
    fn from(error: ProviderError) -> Self {
        Self::Provider { error }
    }
}

impl From<StorageError> for CommandError {
    fn from(error: StorageError) -> Self {
        match error {
            StorageError::NotFound(what) => Self::NotFound { what: what.into() },
            StorageError::Invalid(message) => Self::Invalid { message },
            other => {
                tracing::error!(error = %other, "storage error");
                Self::internal("the local database failed")
            }
        }
    }
}

impl From<doomscroll_media::MediaError> for CommandError {
    fn from(error: doomscroll_media::MediaError) -> Self {
        match error {
            doomscroll_media::MediaError::UnknownToken => Self::NotFound {
                what: "media".into(),
            },
            doomscroll_media::MediaError::Disallowed => {
                Self::invalid("the media is not from a supported provider")
            }
            other => Self::internal(other.to_string()),
        }
    }
}

impl From<tauri_plugin_webbridge::Error> for CommandError {
    fn from(error: tauri_plugin_webbridge::Error) -> Self {
        tracing::warn!(%error, "provider session failed");
        Self::Provider {
            error: ProviderError::bridge(error.to_string()),
        }
    }
}

pub type CommandResult<T> = Result<T, CommandError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_a_tagged_union() {
        let error = CommandError::from(ProviderError::AuthRequired);
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            serde_json::json!({ "kind": "provider", "error": { "code": "authRequired" } })
        );
        let error = CommandError::from(StorageError::NotFound("board"));
        assert_eq!(
            serde_json::to_value(error).unwrap(),
            serde_json::json!({ "kind": "notFound", "what": "board" })
        );
    }
}
