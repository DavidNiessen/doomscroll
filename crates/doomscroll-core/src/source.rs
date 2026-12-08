//! What a feed shows: recommendations, a hashtag, a creator, ...

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The content source of a feed.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum FeedSource {
    /// The provider's recommendation feed ("For You", Reels, Shorts).
    ForYou,
    /// Content from accounts the signed-in user follows.
    Following,
    /// Items tagged with a hashtag (without the leading `#`).
    Hashtag { tag: String },
    /// Items posted by one creator (handle without the leading `@`).
    Creator { handle: String },
    /// Search results for a free-text query.
    Search { query: String },
}

impl FeedSource {
    pub const fn kind(&self) -> SourceKind {
        match self {
            Self::ForYou => SourceKind::ForYou,
            Self::Following => SourceKind::Following,
            Self::Hashtag { .. } => SourceKind::Hashtag,
            Self::Creator { .. } => SourceKind::Creator,
            Self::Search { .. } => SourceKind::Search,
        }
    }

    /// Normalizes user input: trims whitespace and strips `#` / `@` prefixes.
    #[must_use]
    pub fn normalized(self) -> Self {
        fn clean(value: &str, prefix: char) -> String {
            value.trim().trim_start_matches(prefix).trim().to_owned()
        }
        match self {
            Self::Hashtag { tag } => Self::Hashtag {
                tag: clean(&tag, '#').to_lowercase(),
            },
            Self::Creator { handle } => Self::Creator {
                handle: clean(&handle, '@'),
            },
            Self::Search { query } => Self::Search {
                query: query.trim().to_owned(),
            },
            other => other,
        }
    }

    /// Whether the source carries a non-empty argument when it needs one.
    pub fn is_valid(&self) -> bool {
        match self {
            Self::Hashtag { tag } => !tag.trim().trim_start_matches('#').is_empty(),
            Self::Creator { handle } => !handle.trim().trim_start_matches('@').is_empty(),
            Self::Search { query } => !query.trim().is_empty(),
            Self::ForYou | Self::Following => true,
        }
    }
}

/// The kind of a [`FeedSource`], without its arguments.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SourceKind {
    ForYou,
    Following,
    Hashtag,
    Creator,
    Search,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_prefixes_and_case() {
        let tag = FeedSource::Hashtag {
            tag: "  #CatsOfTikTok ".into(),
        }
        .normalized();
        assert_eq!(
            tag,
            FeedSource::Hashtag {
                tag: "catsoftiktok".into()
            }
        );
        let creator = FeedSource::Creator {
            handle: "@SomeOne".into(),
        }
        .normalized();
        assert_eq!(
            creator,
            FeedSource::Creator {
                handle: "SomeOne".into()
            }
        );
    }

    #[test]
    fn validates_arguments() {
        assert!(FeedSource::ForYou.is_valid());
        assert!(!FeedSource::Hashtag { tag: " # ".into() }.is_valid());
        assert!(
            !FeedSource::Search {
                query: String::new()
            }
            .is_valid()
        );
    }

    #[test]
    fn serializes_as_tagged_union() {
        let json = serde_json::to_value(FeedSource::Creator { handle: "x".into() }).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "kind": "creator", "handle": "x" })
        );
        let json = serde_json::to_value(FeedSource::ForYou).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "forYou" }));
    }
}
