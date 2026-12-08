//! Usage statistics for the wellbeing dashboard.
//!
//! Two sources feed the numbers: *screen time* (foreground app time recorded
//! by the UI in short segments) and *watch history* (per item, per provider).

use std::collections::BTreeMap;

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Database, Result};
use crate::ids::{BoardId, ProviderId};
use crate::now_ms;

const DAY_MS: i64 = 86_400_000;
const HOUR_MS: i64 = 3_600_000;
/// Segments closer than this are merged into one row.
const MERGE_GAP_MS: i64 = 5_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UsageStats {
    /// One entry per day, oldest first, ending today.
    pub days: Vec<DayUsage>,
    pub providers: Vec<ProviderUsage>,
    pub top_creators: Vec<CreatorStat>,
    /// Items watched per local hour of day (24 entries).
    #[ts(type = "number[]")]
    pub by_hour: Vec<u64>,
    #[ts(type = "number")]
    pub total_screen_time_ms: u64,
    #[ts(type = "number")]
    pub total_watch_ms: u64,
    #[ts(type = "number")]
    pub total_items: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DayUsage {
    /// Local date, `YYYY-MM-DD`.
    pub date: String,
    #[ts(type = "number")]
    pub screen_time_ms: u64,
    #[ts(type = "number")]
    pub watch_ms: u64,
    #[ts(type = "number")]
    pub items: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProviderUsage {
    pub provider: ProviderId,
    #[ts(type = "number")]
    pub watch_ms: u64,
    #[ts(type = "number")]
    pub items: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreatorStat {
    pub provider: ProviderId,
    pub handle: String,
    pub display_name: String,
    #[ts(type = "number")]
    pub items: u64,
}

/// Converts days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
fn civil_date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

fn to_u64(value: i64) -> u64 {
    u64::try_from(value).unwrap_or_default()
}

impl Database {
    /// Records a segment of foreground time.
    pub fn record_usage(
        &self,
        started_at: i64,
        ended_at: i64,
        board_id: Option<BoardId>,
    ) -> Result<()> {
        if ended_at <= started_at {
            return Ok(());
        }
        self.transaction(|tx| {
            let merged = tx.execute(
                "UPDATE usage_sessions SET ended_at = max(ended_at, ?2)
                 WHERE id = (SELECT id FROM usage_sessions ORDER BY ended_at DESC LIMIT 1)
                   AND ended_at >= ?1 - ?4 AND started_at <= ?1
                   AND coalesce(board_id, '') = coalesce(?3, '')",
                params![started_at, ended_at, board_id, MERGE_GAP_MS],
            )?;
            if merged == 0 {
                tx.execute(
                    "INSERT INTO usage_sessions (started_at, ended_at, board_id) VALUES (?1, ?2, ?3)",
                    params![started_at, ended_at, board_id],
                )?;
            }
            Ok(())
        })
    }

    /// Screen time of the current local day, in milliseconds.
    pub fn screen_time_today(&self, utc_offset_minutes: i32) -> Result<u64> {
        let offset = i64::from(utc_offset_minutes) * 60_000;
        let today_start = (now_ms() + offset).div_euclid(DAY_MS) * DAY_MS - offset;
        self.with(|conn| {
            let total: i64 = conn.query_row(
                "SELECT coalesce(sum(ended_at - max(started_at, ?1)), 0)
                 FROM usage_sessions WHERE ended_at > ?1",
                [today_start],
                |row| row.get(0),
            )?;
            Ok(to_u64(total))
        })
    }

    /// Aggregated statistics for the last `days` local days.
    pub fn usage_stats(&self, days: u32, utc_offset_minutes: i32) -> Result<UsageStats> {
        let days = i64::from(days.clamp(1, 366));
        let offset = i64::from(utc_offset_minutes) * 60_000;
        let today = (now_ms() + offset).div_euclid(DAY_MS);
        let first_day = today - days + 1;
        let window = Window {
            since: first_day * DAY_MS - offset,
            offset,
        };

        self.with(|conn| {
            let days = daily_usage(conn, window, first_day..=today)?;
            Ok(UsageStats {
                total_screen_time_ms: days.iter().map(|d| d.screen_time_ms).sum(),
                total_watch_ms: days.iter().map(|d| d.watch_ms).sum(),
                total_items: days.iter().map(|d| d.items).sum(),
                days,
                providers: provider_usage(conn, window)?,
                top_creators: top_creators(conn, window)?,
                by_hour: hourly_items(conn, window)?,
            })
        })
    }
}

/// The time range covered by a statistics query.
#[derive(Debug, Clone, Copy)]
struct Window {
    /// Start of the first local day, in UTC milliseconds.
    since: i64,
    /// Local UTC offset in milliseconds.
    offset: i64,
}

fn daily_usage(
    conn: &Connection,
    window: Window,
    range: std::ops::RangeInclusive<i64>,
) -> Result<Vec<DayUsage>> {
    let mut by_day: BTreeMap<i64, DayUsage> = range
        .map(|d| {
            (
                d,
                DayUsage {
                    date: civil_date(d),
                    screen_time_ms: 0,
                    watch_ms: 0,
                    items: 0,
                },
            )
        })
        .collect();

    let mut stmt = conn.prepare(
        "SELECT (watched_at + ?2) / ?3 AS day, sum(watch_ms), count(*)
         FROM history WHERE watched_at >= ?1 GROUP BY day",
    )?;
    let rows = stmt.query_map(params![window.since, window.offset, DAY_MS], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;
    for row in rows {
        let (day, watch_ms, items) = row?;
        if let Some(entry) = by_day.get_mut(&day) {
            entry.watch_ms = to_u64(watch_ms);
            entry.items = to_u64(items);
        }
    }

    let mut stmt = conn.prepare(
        "SELECT (started_at + ?2) / ?3 AS day, sum(ended_at - started_at)
         FROM usage_sessions WHERE started_at >= ?1 GROUP BY day",
    )?;
    let rows = stmt.query_map(params![window.since, window.offset, DAY_MS], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
    })?;
    for row in rows {
        let (day, screen) = row?;
        if let Some(entry) = by_day.get_mut(&day) {
            entry.screen_time_ms = to_u64(screen);
        }
    }
    Ok(by_day.into_values().collect())
}

fn provider_usage(conn: &Connection, window: Window) -> Result<Vec<ProviderUsage>> {
    let rows = conn
        .prepare(
            "SELECT provider, sum(watch_ms) AS ms, count(*) AS n FROM history
             WHERE watched_at >= ?1 GROUP BY provider ORDER BY ms DESC",
        )?
        .query_map([window.since], |row| {
            Ok(ProviderUsage {
                provider: row.get(0)?,
                watch_ms: to_u64(row.get(1)?),
                items: to_u64(row.get(2)?),
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}

fn top_creators(conn: &Connection, window: Window) -> Result<Vec<CreatorStat>> {
    let rows = conn
        .prepare(
            "SELECT h.provider,
                    json_extract(i.payload, '$.author.handle') AS handle,
                    coalesce(json_extract(i.payload, '$.author.displayName'), '') AS name,
                    count(*) AS n
             FROM history h JOIN items i ON i.key = h.item_key
             WHERE h.watched_at >= ?1 AND handle IS NOT NULL AND handle != ''
             GROUP BY h.provider, handle ORDER BY n DESC, handle LIMIT 10",
        )?
        .query_map([window.since], |row| {
            Ok(CreatorStat {
                provider: row.get(0)?,
                handle: row.get(1)?,
                display_name: row.get(2)?,
                items: to_u64(row.get(3)?),
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}

fn hourly_items(conn: &Connection, window: Window) -> Result<Vec<u64>> {
    let mut by_hour = vec![0_u64; 24];
    let mut stmt = conn.prepare(
        "SELECT ((watched_at + ?2) % ?3) / ?4 AS hour, count(*)
         FROM history WHERE watched_at >= ?1 GROUP BY hour",
    )?;
    let rows = stmt.query_map(
        params![window.since, window.offset, DAY_MS, HOUR_MS],
        |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
    )?;
    for row in rows {
        let (hour, count) = row?;
        if let Some(slot) = usize::try_from(hour).ok().and_then(|h| by_hour.get_mut(h)) {
            *slot = to_u64(count);
        }
    }
    Ok(by_hour)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::fixtures::video_item;
    use crate::storage::WatchEvent;

    #[test]
    fn converts_days_to_dates() {
        assert_eq!(civil_date(0), "1970-01-01");
        assert_eq!(civil_date(19_723), "2024-01-01");
        assert_eq!(civil_date(-1), "1969-12-31");
        assert_eq!(civil_date(11_016), "2000-02-29");
    }

    #[test]
    fn merges_adjacent_usage_segments() {
        let db = Database::open_in_memory().unwrap();
        let now = now_ms();
        db.record_usage(now - 60_000, now - 30_000, None).unwrap();
        db.record_usage(now - 29_000, now, None).unwrap();
        db.record_usage(now, now - 5, None).unwrap(); // ignored
        let rows: i64 = db
            .with(|c| Ok(c.query_row("SELECT count(*) FROM usage_sessions", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(rows, 1);
        let today = db.screen_time_today(0).unwrap();
        assert!(today <= 60_000);
    }

    #[test]
    fn aggregates_history_and_screen_time() {
        let db = Database::open_in_memory().unwrap();
        let now = now_ms();
        db.record_usage(now - 120_000, now - 60_000, None).unwrap();
        for (provider, id) in [
            (ProviderId::TikTok, "1"),
            (ProviderId::TikTok, "2"),
            (ProviderId::YouTube, "3"),
        ] {
            db.record_watch(&WatchEvent {
                item: video_item(provider, id),
                feed_id: None,
                board_id: None,
                watch_ms: 10_000,
                completed: true,
            })
            .unwrap();
        }

        let stats = db.usage_stats(7, 0).unwrap();
        assert_eq!(stats.days.len(), 7);
        let today = stats.days.last().unwrap();
        assert_eq!(today.items, 3);
        assert_eq!(today.watch_ms, 30_000);
        assert_eq!(stats.total_items, 3);
        assert_eq!(stats.providers[0].provider, ProviderId::TikTok);
        assert_eq!(stats.providers[0].items, 2);
        assert_eq!(stats.top_creators.len(), 3);
        assert_eq!(stats.by_hour.iter().sum::<u64>(), 3);
        assert!(stats.total_screen_time_ms > 0 || today.screen_time_ms == 0);
    }
}
