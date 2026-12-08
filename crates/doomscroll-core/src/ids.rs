//! Strongly typed identifiers.

use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

/// A content provider supported by Doomscroll.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ProviderId {
    #[serde(rename = "tiktok")]
    TikTok,
    Instagram,
    #[serde(rename = "youtube")]
    YouTube,
}

impl ProviderId {
    /// All providers, in display order.
    pub const ALL: [Self; 3] = [Self::TikTok, Self::Instagram, Self::YouTube];

    /// Stable machine name, as used in storage and on the wire.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::TikTok => "tiktok",
            Self::Instagram => "instagram",
            Self::YouTube => "youtube",
        }
    }

    /// Human readable product name.
    pub const fn display_name(self) -> &'static str {
        match self {
            Self::TikTok => "TikTok",
            Self::Instagram => "Instagram",
            Self::YouTube => "YouTube",
        }
    }
}

impl fmt::Display for ProviderId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Error returned when parsing an unknown provider name.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("unknown provider `{0}`")]
pub struct UnknownProvider(pub String);

impl FromStr for ProviderId {
    type Err = UnknownProvider;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::ALL
            .into_iter()
            .find(|p| p.as_str() == s)
            .ok_or_else(|| UnknownProvider(s.to_owned()))
    }
}

/// Globally unique key of a feed item: `<provider>:<provider item id>`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(transparent)]
#[ts(export)]
pub struct ItemKey(String);

impl ItemKey {
    pub fn new(provider: ProviderId, id: &str) -> Self {
        Self(format!("{provider}:{id}"))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Provider encoded in the key, if it is well formed.
    pub fn provider(&self) -> Option<ProviderId> {
        self.0.split_once(':').and_then(|(p, _)| p.parse().ok())
    }
}

impl fmt::Display for ItemKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<String> for ItemKey {
    fn from(value: String) -> Self {
        Self(value)
    }
}

macro_rules! uuid_id {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
        #[serde(transparent)]
        #[ts(export, type = "string")]
        pub struct $name(Uuid);

        impl $name {
            /// Creates a new, time-ordered identifier.
            pub fn new() -> Self {
                Self(Uuid::now_v7())
            }

            pub const fn from_uuid(uuid: Uuid) -> Self {
                Self(uuid)
            }

            pub const fn as_uuid(&self) -> &Uuid {
                &self.0
            }

            /// The raw 16 bytes, e.g. for webview profile identifiers.
            pub const fn as_bytes(&self) -> &[u8; 16] {
                self.0.as_bytes()
            }
        }

        impl Default for $name {
            fn default() -> Self {
                Self::new()
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                self.0.fmt(f)
            }
        }

        impl FromStr for $name {
            type Err = uuid::Error;

            fn from_str(s: &str) -> Result<Self, Self::Err> {
                Uuid::parse_str(s).map(Self)
            }
        }
    };
}

uuid_id!(
    /// Identifies a signed-in provider account.
    AccountId
);
uuid_id!(
    /// Identifies a feed (a column on a board).
    FeedId
);
uuid_id!(
    /// Identifies a board (a saved multi-feed layout).
    BoardId
);
uuid_id!(
    /// Identifies a user collection of saved items.
    CollectionId
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_round_trips_through_strings() {
        for provider in ProviderId::ALL {
            assert_eq!(provider.as_str().parse::<ProviderId>(), Ok(provider));
            let json = serde_json::to_string(&provider).unwrap();
            assert_eq!(json, format!("\"{}\"", provider.as_str()));
        }
        assert!("myspace".parse::<ProviderId>().is_err());
    }

    #[test]
    fn item_key_encodes_provider() {
        let key = ItemKey::new(ProviderId::TikTok, "7301");
        assert_eq!(key.as_str(), "tiktok:7301");
        assert_eq!(key.provider(), Some(ProviderId::TikTok));
        assert_eq!(ItemKey::from("nope".to_owned()).provider(), None);
    }

    #[test]
    fn uuid_ids_parse_and_display() {
        let id = FeedId::new();
        assert_eq!(id.to_string().parse::<FeedId>().unwrap(), id);
    }
}
