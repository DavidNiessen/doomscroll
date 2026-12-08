//! Helpers for picking apart loosely structured provider JSON.

use serde_json::Value;

/// Depth-first search for every value stored under `key`.
pub fn find_all<'a>(value: &'a Value, key: &str) -> Vec<&'a Value> {
    let mut out = Vec::new();
    collect(value, key, &mut out);
    out
}

fn collect<'a>(value: &'a Value, key: &str, out: &mut Vec<&'a Value>) {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                if k == key {
                    out.push(v);
                }
                collect(v, key, out);
            }
        }
        Value::Array(items) => items.iter().for_each(|v| collect(v, key, out)),
        _ => {}
    }
}

/// Depth-first search for the first value stored under `key`.
pub fn find_first<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    match value {
        Value::Object(map) => map
            .get(key)
            .or_else(|| map.values().find_map(|v| find_first(v, key))),
        Value::Array(items) => items.iter().find_map(|v| find_first(v, key)),
        _ => None,
    }
}

/// Follows a path of object keys and returns a string.
pub fn str_at<'a>(value: &'a Value, path: &[&str]) -> Option<&'a str> {
    path.iter()
        .try_fold(value, |v, key| v.get(key))
        .and_then(Value::as_str)
}

/// Reads a number that may be encoded as JSON number or string.
pub fn u64_of(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::Number(n) => n.as_u64().or_else(|| n.as_f64().and_then(round_to_u64)),
        Value::String(s) => parse_count(s),
        _ => None,
    }
}

/// Parses human readable counts such as `21K`, `2.7M`, `1,234` or
/// `View 11,392 comments`. Returns `None` if no number is present.
pub fn parse_count(text: &str) -> Option<u64> {
    let start = text.find(|c: char| c.is_ascii_digit())?;
    let rest = &text[start..];
    let number_len = rest
        .find(|c: char| !(c.is_ascii_digit() || c == ',' || c == '.'))
        .unwrap_or(rest.len());
    let digits = rest[..number_len].replace(',', "");
    let value: f64 = digits.trim_end_matches('.').parse().ok()?;
    // A magnitude suffix must directly follow the number and stand alone:
    // `2.7M views` is 2.7 million, `5 min ago` is five.
    let mut suffix = rest[number_len..].chars();
    let multiplier = match (suffix.next(), suffix.next()) {
        (Some(c), next) if next.is_none_or(|n| !n.is_alphabetic()) => {
            match c.to_ascii_lowercase() {
                'k' => 1e3,
                'm' => 1e6,
                'b' => 1e9,
                _ => 1.0,
            }
        }
        _ => 1.0,
    };
    round_to_u64(value * multiplier)
}

/// Rounds a float to the nearest `u64`, or `None` if it is out of range.
pub fn round_to_u64(value: f64) -> Option<u64> {
    let rounded = value.round();
    // 2^64 is exactly representable; anything at or above it (or NaN)
    // fails the range check instead of saturating.
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the range is checked right before the cast"
    )]
    (0.0..18_446_744_073_709_551_616.0)
        .contains(&rounded)
        .then_some(rounded as u64)
}

/// Width divided by height, if both are known and non-zero.
pub fn aspect_ratio(width: Option<u32>, height: Option<u32>) -> Option<f32> {
    match (width, height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            #[expect(
                clippy::cast_possible_truncation,
                reason = "a ratio needs no more than f32 precision"
            )]
            let ratio = (f64::from(w) / f64::from(h)) as f32;
            Some(ratio)
        }
        _ => None,
    }
}

/// Removes repeated entries while keeping the first occurrence's position.
pub fn dedup_in_order(values: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for value in values {
        if !out.contains(&value) {
            out.push(value);
        }
    }
    out
}

/// Extracts `#hashtags` from free text, lower-cased and de-duplicated.
pub fn extract_hashtags(text: &str) -> Vec<String> {
    let mut tags: Vec<String> = Vec::new();
    for part in text.split('#').skip(1) {
        let tag: String = part
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect::<String>()
            .to_lowercase();
        if !tag.is_empty() && !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    tags
}

/// Converts phrases like `3 days ago` into an absolute timestamp (ms).
pub fn parse_relative_time(text: &str, now_ms: i64) -> Option<i64> {
    let lower = text.to_lowercase();
    let amount = parse_count(&lower).unwrap_or(1);
    let unit_ms: i64 = [
        ("second", 1_000),
        ("minute", 60_000),
        ("hour", 3_600_000),
        ("day", 86_400_000),
        ("week", 604_800_000),
        ("month", 2_629_800_000),
        ("year", 31_557_600_000),
    ]
    .into_iter()
    .find(|(unit, _)| lower.contains(unit))?
    .1;
    let amount = i64::try_from(amount).ok()?;
    Some(now_ms - amount.saturating_mul(unit_ms))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn finds_nested_values() {
        let value = json!({ "a": [{ "x": 1 }, { "b": { "x": 2 } }], "x": 3 });
        assert_eq!(find_all(&value, "x"), [&json!(1), &json!(2), &json!(3)]);
        assert_eq!(find_first(&value, "x"), Some(&json!(3)));
        assert_eq!(find_first(&value, "missing"), None);
        assert_eq!(
            str_at(&json!({ "a": { "b": "c" } }), &["a", "b"]),
            Some("c")
        );
    }

    #[test]
    fn parses_counts() {
        assert_eq!(parse_count("21K"), Some(21_000));
        assert_eq!(parse_count("2.7M"), Some(2_700_000));
        assert_eq!(parse_count("1.2B views"), Some(1_200_000_000));
        assert_eq!(parse_count("View 11,392 comments"), Some(11_392));
        assert_eq!(parse_count("42"), Some(42));
        assert_eq!(parse_count("3 months ago"), Some(3));
        assert_eq!(parse_count("5 min ago"), Some(5));
        assert_eq!(parse_count("12Mio"), Some(12));
        assert_eq!(parse_count("Share"), None);
        assert_eq!(u64_of(Some(&json!("1.5K"))), Some(1_500));
        assert_eq!(u64_of(Some(&json!(7))), Some(7));
        assert_eq!(u64_of(None), None);
    }

    #[test]
    fn extracts_hashtags() {
        assert_eq!(
            extract_hashtags("so good #Cats #cute_pets!! #cats #日本"),
            ["cats", "cute_pets", "日本"]
        );
        assert!(extract_hashtags("no tags # here").is_empty());
    }

    #[test]
    fn parses_relative_times() {
        let now = 1_000_000_000_000;
        assert_eq!(
            parse_relative_time("2 days ago", now),
            Some(now - 2 * 86_400_000)
        );
        assert_eq!(
            parse_relative_time("1 month ago", now),
            Some(now - 2_629_800_000)
        );
        assert_eq!(parse_relative_time("Streamed", now), None);
    }

    #[test]
    fn rounds_floats_only_within_range() {
        assert_eq!(round_to_u64(12.6), Some(13));
        assert_eq!(round_to_u64(-0.4), Some(0));
        assert_eq!(round_to_u64(-1.0), None);
        assert_eq!(round_to_u64(f64::NAN), None);
        assert_eq!(round_to_u64(f64::INFINITY), None);
        assert_eq!(round_to_u64(1e20), None);
    }

    #[test]
    fn computes_aspect_ratios() {
        assert_eq!(aspect_ratio(Some(1080), Some(1920)), Some(0.5625));
        assert_eq!(aspect_ratio(Some(1080), Some(0)), None);
        assert_eq!(aspect_ratio(None, Some(1920)), None);
    }

    #[test]
    fn dedups_in_order() {
        let tags = ["b", "a", "b", "c", "a"].map(str::to_owned);
        assert_eq!(dedup_in_order(tags), ["b", "a", "c"]);
    }
}
