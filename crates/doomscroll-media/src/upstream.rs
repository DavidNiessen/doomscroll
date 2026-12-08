//! Range requests to provider CDNs.

use doomscroll_net::reqwest::{self, StatusCode, header};

use crate::error::MediaError;
use crate::range::ContentRange;
use crate::registry::Source;

/// Bytes received from the CDN.
#[derive(Debug)]
pub(crate) struct Fetched {
    /// Offset of the first byte of `body` in the resource.
    pub start: u64,
    /// Length of the whole resource.
    pub total: u64,
    pub content_type: Option<String>,
    pub body: Vec<u8>,
}

/// Requests bytes `start..=end` of `source`.
///
/// CDNs that ignore `Range` answer with the whole resource; that is accepted
/// up to `full_limit` bytes. A CDN may also return fewer bytes than asked.
pub(crate) async fn fetch(
    source: &Source,
    start: u64,
    end: u64,
    full_limit: u64,
) -> Result<Fetched, MediaError> {
    let context = &source.context;
    let mut request = context
        .client
        .get(source.url.clone())
        .header(header::RANGE, format!("bytes={start}-{end}"))
        // Ranges address the stored bytes; a compressed transfer would make
        // the offsets meaningless.
        .header(header::ACCEPT_ENCODING, "identity")
        .header(header::ACCEPT, "*/*");
    if let Some(referer) = &context.policy.referer {
        request = request.header(header::REFERER, referer);
    }
    let response = request.send().await.map_err(upstream_error)?;
    let status = response.status();
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let content_range = response
        .headers()
        .get(header::CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);

    match status {
        StatusCode::PARTIAL_CONTENT => {
            let range = content_range
                .as_deref()
                .and_then(ContentRange::parse)
                .ok_or_else(|| MediaError::Upstream("invalid Content-Range".into()))?;
            let total = range
                .total
                .ok_or_else(|| MediaError::Upstream("the media length is unknown".into()))?;
            if range.start != start || range.end > end {
                return Err(MediaError::Upstream(
                    "the server answered a different range".into(),
                ));
            }
            let expected = range.end - range.start + 1;
            let body = read_body(response, expected).await?;
            if body.len() as u64 != expected {
                return Err(MediaError::Upstream("the response was cut short".into()));
            }
            Ok(Fetched {
                start,
                total,
                content_type,
                body,
            })
        }
        StatusCode::OK => {
            if response
                .content_length()
                .is_some_and(|length| length > full_limit)
            {
                return Err(MediaError::TooLarge);
            }
            let body = read_body(response, full_limit).await?;
            if body.is_empty() {
                return Err(MediaError::Upstream("the media is empty".into()));
            }
            Ok(Fetched {
                start: 0,
                total: body.len() as u64,
                content_type,
                body,
            })
        }
        StatusCode::RANGE_NOT_SATISFIABLE => {
            let length = content_range
                .as_deref()
                .and_then(|value| value.trim().strip_prefix("bytes */"))
                .and_then(|length| length.trim().parse().ok())
                .ok_or_else(|| MediaError::Upstream("range not satisfiable".into()))?;
            Err(MediaError::RangeNotSatisfiable { length })
        }
        // Signed CDN links answer these once they expire.
        StatusCode::UNAUTHORIZED
        | StatusCode::FORBIDDEN
        | StatusCode::NOT_FOUND
        | StatusCode::GONE => Err(MediaError::Expired),
        StatusCode::TOO_MANY_REQUESTS => Err(MediaError::RateLimited),
        status if status.is_redirection() => Err(MediaError::Upstream(
            "redirected to a host the provider does not use for media".into(),
        )),
        status => Err(MediaError::Upstream(format!("status {}", status.as_u16()))),
    }
}

/// Reads at most `limit` bytes; more is an error.
async fn read_body(mut response: reqwest::Response, limit: u64) -> Result<Vec<u8>, MediaError> {
    let capacity = response.content_length().unwrap_or(0).min(limit);
    let mut body = Vec::with_capacity(usize::try_from(capacity).unwrap_or(0));
    while let Some(chunk) = response.chunk().await.map_err(upstream_error)? {
        if (body.len() + chunk.len()) as u64 > limit {
            return Err(MediaError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// Converts a client error without its URL: CDN URLs carry signatures that
/// must not end up in logs.
fn upstream_error(error: reqwest::Error) -> MediaError {
    if error.is_timeout() {
        MediaError::Upstream("the media server timed out".into())
    } else {
        MediaError::Upstream(error.without_url().to_string())
    }
}
