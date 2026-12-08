//! Content filters applied to every feed before items reach the UI.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::ids::ProviderId;
use crate::model::FeedItem;

/// A compiled set of filter rules.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FilterSet {
    keywords: Vec<String>,
    hashtags: Vec<String>,
    creators: Vec<(Option<ProviderId>, String)>,
    pub hide_sponsored: bool,
    pub min_duration_ms: Option<u64>,
    pub max_duration_ms: Option<u64>,
}

/// A user-defined filter rule as stored and edited in the UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FilterRule {
    pub id: String,
    pub kind: FilterRuleKind,
    /// Keyword/phrase, hashtag (without `#`) or creator handle (without `@`).
    pub value: String,
    /// Limits a creator rule to one provider.
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<ProviderId>,
    #[ts(type = "number")]
    pub created_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum FilterRuleKind {
    Keyword,
    Hashtag,
    Creator,
}

impl FilterRuleKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Keyword => "keyword",
            Self::Hashtag => "hashtag",
            Self::Creator => "creator",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "keyword" => Some(Self::Keyword),
            "hashtag" => Some(Self::Hashtag),
            "creator" => Some(Self::Creator),
            _ => None,
        }
    }
}

/// Why an item was filtered out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "reason", content = "value", rename_all = "camelCase")]
#[ts(export)]
pub enum FilterReason {
    Keyword(String),
    Hashtag(String),
    Creator(String),
    Sponsored,
    TooShort,
    TooLong,
    AlreadySeen,
    Duplicate,
}

/// Normalizes text for matching: lower-case, `#`/`@` prefixes removed.
fn normalize(value: &str) -> String {
    value
        .trim()
        .trim_start_matches(['#', '@'])
        .trim()
        .to_lowercase()
}

/// Whether `needle` occurs in `haystack` on word boundaries.
fn contains_word(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    haystack.match_indices(needle).any(|(start, _)| {
        let end = start + needle.len();
        let before_ok = haystack[..start]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        let after_ok = haystack[end..]
            .chars()
            .next()
            .is_none_or(|c| !c.is_alphanumeric());
        before_ok && after_ok
    })
}

impl FilterSet {
    /// Builds a filter set from stored rules.
    pub fn from_rules<'a>(rules: impl IntoIterator<Item = &'a FilterRule>) -> Self {
        let mut set = Self::default();
        for rule in rules {
            let value = normalize(&rule.value);
            if value.is_empty() {
                continue;
            }
            match rule.kind {
                FilterRuleKind::Keyword => set.keywords.push(value),
                FilterRuleKind::Hashtag => set.hashtags.push(value),
                FilterRuleKind::Creator => set.creators.push((rule.provider, value)),
            }
        }
        set
    }

    /// Whether no rule is active.
    pub fn is_empty(&self) -> bool {
        self.keywords.is_empty()
            && self.hashtags.is_empty()
            && self.creators.is_empty()
            && !self.hide_sponsored
            && self.min_duration_ms.is_none()
            && self.max_duration_ms.is_none()
    }

    /// Returns why `item` must be hidden, or `None` to keep it.
    pub fn evaluate(&self, item: &FeedItem) -> Option<FilterReason> {
        if self.hide_sponsored && item.sponsored {
            return Some(FilterReason::Sponsored);
        }
        if let Some(duration) = item.duration_ms {
            if self.min_duration_ms.is_some_and(|min| duration < min) {
                return Some(FilterReason::TooShort);
            }
            if self.max_duration_ms.is_some_and(|max| duration > max) {
                return Some(FilterReason::TooLong);
            }
        }

        let handle = item.author.handle.to_lowercase();
        if let Some((_, creator)) = self.creators.iter().find(|(provider, creator)| {
            provider.is_none_or(|p| p == item.provider) && *creator == handle
        }) {
            return Some(FilterReason::Creator(creator.clone()));
        }

        if let Some(tag) = item.hashtags.iter().find_map(|tag| {
            let tag = normalize(tag);
            self.hashtags.contains(&tag).then_some(tag)
        }) {
            return Some(FilterReason::Hashtag(tag));
        }

        if !self.keywords.is_empty() {
            let text = item.searchable_text().to_lowercase();
            if let Some(keyword) = self.keywords.iter().find(|k| contains_word(&text, k)) {
                return Some(FilterReason::Keyword(keyword.clone()));
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::fixtures::video_item;

    fn rule(kind: FilterRuleKind, value: &str) -> FilterRule {
        FilterRule {
            id: value.into(),
            kind,
            value: value.into(),
            provider: None,
            created_at: 0,
        }
    }

    #[test]
    fn keywords_match_whole_words_case_insensitively() {
        let set = FilterSet::from_rules(&[rule(FilterRuleKind::Keyword, "Spoiler")]);
        let mut item = video_item(ProviderId::TikTok, "1");
        item.caption = "Huge SPOILER ahead!".into();
        assert_eq!(
            set.evaluate(&item),
            Some(FilterReason::Keyword("spoiler".into()))
        );
        item.caption = "spoilers are fine".into();
        assert_eq!(set.evaluate(&item), None);
    }

    #[test]
    fn keyword_phrases_and_unicode() {
        let set = FilterSet::from_rules(&[rule(FilterRuleKind::Keyword, "grüne soße")]);
        let mut item = video_item(ProviderId::TikTok, "1");
        item.caption = "Heute: Grüne Soße 🌿".into();
        assert!(set.evaluate(&item).is_some());
    }

    #[test]
    fn hashtags_ignore_prefix_and_case() {
        let set = FilterSet::from_rules(&[rule(FilterRuleKind::Hashtag, "#FYP")]);
        let item = video_item(ProviderId::Instagram, "1");
        assert_eq!(
            set.evaluate(&item),
            Some(FilterReason::Hashtag("fyp".into()))
        );
    }

    #[test]
    fn creator_rules_can_be_scoped_to_a_provider() {
        let mut scoped = rule(FilterRuleKind::Creator, "@Creator_1");
        scoped.provider = Some(ProviderId::YouTube);
        let set = FilterSet::from_rules(&[scoped]);
        assert_eq!(set.evaluate(&video_item(ProviderId::TikTok, "1")), None);
        assert!(
            set.evaluate(&video_item(ProviderId::YouTube, "1"))
                .is_some()
        );
    }

    #[test]
    fn sponsored_and_duration_rules() {
        let mut set = FilterSet {
            hide_sponsored: true,
            min_duration_ms: Some(20_000),
            ..FilterSet::default()
        };
        let mut item = video_item(ProviderId::TikTok, "1");
        assert_eq!(set.evaluate(&item), Some(FilterReason::TooShort));
        item.sponsored = true;
        assert_eq!(set.evaluate(&item), Some(FilterReason::Sponsored));
        set.hide_sponsored = false;
        set.min_duration_ms = None;
        set.max_duration_ms = Some(10_000);
        assert_eq!(set.evaluate(&item), Some(FilterReason::TooLong));
    }

    #[test]
    fn empty_rules_are_ignored() {
        let set = FilterSet::from_rules(&[rule(FilterRuleKind::Keyword, "  # ")]);
        assert!(set.is_empty());
    }
}
