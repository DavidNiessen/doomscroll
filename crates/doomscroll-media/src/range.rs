//! HTTP `Range` and `Content-Range` handling for single byte ranges.

/// A requested byte range, before the resource length is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ByteRange {
    /// `bytes=start-` or `bytes=start-end` (end inclusive).
    From { start: u64, end: Option<u64> },
    /// `bytes=-length`: the last `length` bytes.
    Suffix { length: u64 },
}

impl ByteRange {
    /// The whole resource.
    pub const FULL: Self = Self::From {
        start: 0,
        end: None,
    };

    /// Parses a `Range` header. Only the first range of a multi-range
    /// request is honoured; media elements never ask for more than one.
    /// Returns `None` for headers that are not byte ranges or are malformed.
    pub fn parse(header: &str) -> Option<Self> {
        let spec = header.trim().strip_prefix("bytes=")?;
        let first = spec.split(',').next()?.trim();
        let (start, end) = first.split_once('-')?;
        let (start, end) = (start.trim(), end.trim());
        if start.is_empty() {
            let length = end.parse().ok()?;
            return (length > 0).then_some(Self::Suffix { length });
        }
        let start = start.parse().ok()?;
        let end = if end.is_empty() {
            None
        } else {
            Some(end.parse().ok()?)
        };
        if end.is_some_and(|end| end < start) {
            return None;
        }
        Some(Self::From { start, end })
    }

    /// The first byte this range needs, without knowing the length.
    pub const fn start_hint(self) -> u64 {
        match self {
            Self::From { start, .. } => start,
            Self::Suffix { .. } => 0,
        }
    }

    /// Resolves the range against a resource of `length` bytes into an
    /// inclusive `(start, end)` pair, or `None` if it is not satisfiable.
    pub fn resolve(self, length: u64) -> Option<(u64, u64)> {
        if length == 0 {
            return None;
        }
        let last = length - 1;
        match self {
            Self::From { start, end } => {
                (start <= last).then(|| (start, end.map_or(last, |end| end.min(last))))
            }
            Self::Suffix { length: suffix } => Some((length - suffix.min(length), last)),
        }
    }
}

/// A parsed `Content-Range: bytes start-end/total` header.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ContentRange {
    pub start: u64,
    pub end: u64,
    /// `None` when the server answered `*` (unknown length).
    pub total: Option<u64>,
}

impl ContentRange {
    pub fn parse(header: &str) -> Option<Self> {
        let spec = header.trim().strip_prefix("bytes ")?;
        let (range, total) = spec.split_once('/')?;
        let (start, end) = range.split_once('-')?;
        let start = start.trim().parse().ok()?;
        let end = end.trim().parse().ok()?;
        let total = match total.trim() {
            "*" => None,
            total => Some(total.parse().ok()?),
        };
        (end >= start && total.is_none_or(|total| end < total)).then_some(Self {
            start,
            end,
            total,
        })
    }

    pub fn header(start: u64, end: u64, total: u64) -> String {
        format!("bytes {start}-{end}/{total}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_range_headers() {
        assert_eq!(
            ByteRange::parse("bytes=0-"),
            Some(ByteRange::From {
                start: 0,
                end: None
            })
        );
        assert_eq!(
            ByteRange::parse("bytes=100-199, 300-400"),
            Some(ByteRange::From {
                start: 100,
                end: Some(199)
            })
        );
        assert_eq!(
            ByteRange::parse("bytes=-500"),
            Some(ByteRange::Suffix { length: 500 })
        );
        assert_eq!(ByteRange::parse("bytes=5-1"), None);
        assert_eq!(ByteRange::parse("bytes=-0"), None);
        assert_eq!(ByteRange::parse("items=0-1"), None);
        assert_eq!(ByteRange::parse("bytes=a-b"), None);
    }

    #[test]
    fn resolves_ranges_against_lengths() {
        let open = ByteRange::From {
            start: 10,
            end: None,
        };
        assert_eq!(open.resolve(100), Some((10, 99)));
        let closed = ByteRange::From {
            start: 10,
            end: Some(1000),
        };
        assert_eq!(closed.resolve(100), Some((10, 99)));
        assert_eq!(open.resolve(10), None);
        assert_eq!(
            ByteRange::Suffix { length: 30 }.resolve(100),
            Some((70, 99))
        );
        assert_eq!(
            ByteRange::Suffix { length: 300 }.resolve(100),
            Some((0, 99))
        );
        assert_eq!(ByteRange::FULL.resolve(0), None);
    }

    #[test]
    fn parses_content_ranges() {
        assert_eq!(
            ContentRange::parse("bytes 0-99/1000"),
            Some(ContentRange {
                start: 0,
                end: 99,
                total: Some(1000)
            })
        );
        assert_eq!(
            ContentRange::parse("bytes 5-9/*"),
            Some(ContentRange {
                start: 5,
                end: 9,
                total: None
            })
        );
        assert_eq!(ContentRange::parse("bytes 0-99/50"), None);
        assert_eq!(ContentRange::parse("bytes */1000"), None);
        assert_eq!(ContentRange::header(0, 9, 10), "bytes 0-9/10");
    }
}
