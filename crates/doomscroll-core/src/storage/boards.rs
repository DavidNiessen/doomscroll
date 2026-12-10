//! Boards (saved multi-feed layouts) and their feeds (columns).

use rusqlite::{OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::sql::Json;
use super::{Database, Result};
use crate::error::StorageError;
use crate::ids::{AccountId, BoardId, FeedId, ProviderId};
use crate::now_ms;
use crate::source::FeedSource;

/// A saved layout of feeds shown side by side.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Board {
    pub id: BoardId,
    pub name: String,
    /// An emoji chosen by the user.
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Sort order; serialized as a JSON number.
    #[ts(type = "number")]
    pub position: i64,
    pub feeds: Vec<Feed>,
    #[ts(type = "number")]
    pub created_at: i64,
    #[ts(type = "number")]
    pub updated_at: i64,
}

/// One column on a board.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Feed {
    pub id: FeedId,
    pub board_id: BoardId,
    pub provider: ProviderId,
    pub source: FeedSource,
    /// `None` means guest mode (not signed in).
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_id: Option<AccountId>,
    /// Custom title; the UI derives one from the source otherwise.
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Sort order; serialized as a JSON number.
    #[ts(type = "number")]
    pub position: i64,
    pub options: FeedOptions,
}

/// Settings of one feed: its own content rules, and overrides of the global
/// playback settings.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct FeedOptions {
    /// Relative column width (flex grow factor). `None` = 1.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<f32>,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_advance: Option<bool>,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playback_rate: Option<f32>,
    /// Never record this feed in the watch history.
    pub incognito: bool,
    /// Skip items already in the watch history.
    pub hide_watched: bool,
    /// Hide videos shorter than this. `None` allows any length.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_duration_secs: Option<u32>,
    /// Hide videos longer than this. `None` allows any length.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_duration_secs: Option<u32>,
}

impl FeedOptions {
    /// Whether the length rules can let any video through: the longest
    /// allowed is above zero and not shorter than the shortest.
    pub fn has_valid_durations(&self) -> bool {
        match (self.min_duration_secs, self.max_duration_secs) {
            (_, Some(0)) => false,
            (Some(min), Some(max)) => min <= max,
            _ => true,
        }
    }

    /// The shortest and longest video this feed shows, in milliseconds.
    pub fn duration_bounds_ms(&self) -> (Option<u64>, Option<u64>) {
        let ms = |secs: u32| u64::from(secs) * 1000;
        (
            self.min_duration_secs.map(ms),
            self.max_duration_secs.map(ms),
        )
    }
}

/// Data for adding a feed to a board.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewFeed {
    pub provider: ProviderId,
    pub source: FeedSource,
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_id: Option<AccountId>,
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default)]
    pub options: FeedOptions,
}

fn feed_from_row(row: &Row<'_>) -> rusqlite::Result<Feed> {
    let Json(source) = row.get("source")?;
    let Json(options) = row.get("options")?;
    Ok(Feed {
        id: row.get("id")?,
        board_id: row.get("board_id")?,
        provider: row.get("provider")?,
        source,
        account_id: row.get("account_id")?,
        title: row.get("title")?,
        position: row.get("position")?,
        options,
    })
}

fn board_from_row(row: &Row<'_>) -> rusqlite::Result<Board> {
    Ok(Board {
        id: row.get("id")?,
        name: row.get("name")?,
        icon: row.get("icon")?,
        position: row.get("position")?,
        feeds: Vec::new(),
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

impl Database {
    /// All boards with their feeds, in display order.
    pub fn list_boards(&self) -> Result<Vec<Board>> {
        self.with(|conn| {
            let mut boards: Vec<Board> = conn
                .prepare("SELECT * FROM boards ORDER BY position, created_at")?
                .query_map([], board_from_row)?
                .collect::<rusqlite::Result<_>>()?;
            let mut stmt = conn.prepare("SELECT * FROM feeds ORDER BY position, created_at")?;
            for feed in stmt.query_map([], feed_from_row)? {
                let feed = feed?;
                if let Some(board) = boards.iter_mut().find(|b| b.id == feed.board_id) {
                    board.feeds.push(feed);
                }
            }
            Ok(boards)
        })
    }

    pub fn get_board(&self, id: BoardId) -> Result<Board> {
        self.with(|conn| {
            let mut board = conn
                .query_row("SELECT * FROM boards WHERE id = ?1", [id], board_from_row)
                .optional()?
                .ok_or(StorageError::NotFound("board"))?;
            board.feeds = conn
                .prepare("SELECT * FROM feeds WHERE board_id = ?1 ORDER BY position, created_at")?
                .query_map([id], feed_from_row)?
                .collect::<rusqlite::Result<_>>()?;
            Ok(board)
        })
    }

    pub fn get_feed(&self, id: FeedId) -> Result<Feed> {
        self.with(|conn| {
            conn.query_row("SELECT * FROM feeds WHERE id = ?1", [id], feed_from_row)
                .optional()?
                .ok_or(StorageError::NotFound("feed"))
        })
    }

    /// Creates a board with the given feeds, appended after existing boards.
    pub fn create_board(&self, name: &str, icon: Option<&str>, feeds: &[NewFeed]) -> Result<Board> {
        let id = BoardId::new();
        let now = now_ms();
        self.transaction(|tx| {
            let position: i64 = tx.query_row(
                "SELECT coalesce(max(position) + 1, 0) FROM boards",
                [],
                |row| row.get(0),
            )?;
            tx.execute(
                "INSERT INTO boards (id, name, icon, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                params![id, name.trim(), icon, position, now],
            )?;
            for (index, feed) in feeds.iter().enumerate() {
                insert_feed(tx, id, feed, i64::try_from(index).unwrap_or(i64::MAX))?;
            }
            Ok(())
        })?;
        self.get_board(id)
    }

    pub fn update_board(&self, id: BoardId, name: &str, icon: Option<&str>) -> Result<Board> {
        let changed = self.with(|conn| {
            Ok(conn.execute(
                "UPDATE boards SET name = ?2, icon = ?3, updated_at = ?4 WHERE id = ?1",
                params![id, name.trim(), icon, now_ms()],
            )?)
        })?;
        if changed == 0 {
            return Err(StorageError::NotFound("board"));
        }
        self.get_board(id)
    }

    pub fn delete_board(&self, id: BoardId) -> Result<()> {
        self.with(|conn| {
            conn.execute("DELETE FROM boards WHERE id = ?1", [id])?;
            Ok(())
        })
    }

    /// Persists a new board order. Unknown ids are ignored.
    pub fn reorder_boards(&self, ids: &[BoardId]) -> Result<()> {
        self.transaction(|tx| {
            for (position, id) in ids.iter().enumerate() {
                tx.execute(
                    "UPDATE boards SET position = ?2 WHERE id = ?1",
                    params![id, i64::try_from(position).unwrap_or(i64::MAX)],
                )?;
            }
            Ok(())
        })
    }

    /// Appends a feed to a board.
    pub fn add_feed(&self, board_id: BoardId, feed: &NewFeed) -> Result<Feed> {
        let id = self.transaction(|tx| {
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM boards WHERE id = ?1)",
                [board_id],
                |row| row.get(0),
            )?;
            if !exists {
                return Err(StorageError::NotFound("board"));
            }
            let position: i64 = tx.query_row(
                "SELECT coalesce(max(position) + 1, 0) FROM feeds WHERE board_id = ?1",
                [board_id],
                |row| row.get(0),
            )?;
            let id = insert_feed(tx, board_id, feed, position)?;
            touch_board(tx, board_id)?;
            Ok(id)
        })?;
        self.get_feed(id)
    }

    /// Replaces a feed's mutable fields.
    pub fn update_feed(&self, id: FeedId, update: &NewFeed) -> Result<Feed> {
        let changed = self.with(|conn| {
            Ok(conn.execute(
                "UPDATE feeds SET provider = ?2, source = ?3, account_id = ?4, title = ?5, options = ?6
                 WHERE id = ?1",
                params![
                    id,
                    update.provider,
                    Json(update.source.clone().normalized()),
                    update.account_id,
                    update.title.as_deref().map(str::trim).filter(|t| !t.is_empty()),
                    Json(update.options),
                ],
            )?)
        })?;
        if changed == 0 {
            return Err(StorageError::NotFound("feed"));
        }
        self.get_feed(id)
    }

    pub fn remove_feed(&self, id: FeedId) -> Result<()> {
        self.with(|conn| {
            conn.execute("DELETE FROM feeds WHERE id = ?1", [id])?;
            Ok(())
        })
    }

    /// Persists a new column order for `board_id`.
    pub fn reorder_feeds(&self, board_id: BoardId, ids: &[FeedId]) -> Result<()> {
        self.transaction(|tx| {
            for (position, id) in ids.iter().enumerate() {
                tx.execute(
                    "UPDATE feeds SET position = ?3 WHERE id = ?1 AND board_id = ?2",
                    params![id, board_id, i64::try_from(position).unwrap_or(i64::MAX)],
                )?;
            }
            touch_board(tx, board_id)
        })
    }
}

fn insert_feed(
    tx: &rusqlite::Transaction<'_>,
    board_id: BoardId,
    feed: &NewFeed,
    position: i64,
) -> Result<FeedId> {
    let id = FeedId::new();
    tx.execute(
        "INSERT INTO feeds (id, board_id, provider, source, account_id, title, position, options, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            board_id,
            feed.provider,
            Json(feed.source.clone().normalized()),
            feed.account_id,
            feed.title.as_deref().map(str::trim).filter(|t| !t.is_empty()),
            position,
            Json(feed.options),
            now_ms(),
        ],
    )?;
    Ok(id)
}

fn touch_board(tx: &rusqlite::Transaction<'_>, id: BoardId) -> Result<()> {
    tx.execute(
        "UPDATE boards SET updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::NewAccount;

    fn new_feed(provider: ProviderId, source: FeedSource) -> NewFeed {
        NewFeed {
            provider,
            source,
            account_id: None,
            title: None,
            options: FeedOptions::default(),
        }
    }

    #[test]
    fn duration_rules_must_let_videos_through() {
        let options = |min, max| FeedOptions {
            min_duration_secs: min,
            max_duration_secs: max,
            ..FeedOptions::default()
        };
        assert!(options(None, None).has_valid_durations());
        assert!(options(Some(30), None).has_valid_durations());
        assert!(options(Some(30), Some(30)).has_valid_durations());
        assert!(!options(Some(60), Some(30)).has_valid_durations());
        assert!(!options(None, Some(0)).has_valid_durations());
    }

    #[test]
    fn creates_boards_with_feeds_in_order() {
        let db = Database::open_in_memory().unwrap();
        let board = db
            .create_board(
                " Morning mix ",
                Some("☕"),
                &[
                    new_feed(ProviderId::TikTok, FeedSource::ForYou),
                    new_feed(
                        ProviderId::YouTube,
                        FeedSource::Hashtag {
                            tag: "#Cats".into(),
                        },
                    ),
                ],
            )
            .unwrap();
        assert_eq!(board.name, "Morning mix");
        assert_eq!(board.feeds.len(), 2);
        assert_eq!(
            board.feeds[1].source,
            FeedSource::Hashtag { tag: "cats".into() }
        );

        let second = db.create_board("Evening", None, &[]).unwrap();
        assert_eq!(second.position, 1);
        let boards = db.list_boards().unwrap();
        assert_eq!(boards.len(), 2);
        assert_eq!(boards[0].feeds.len(), 2);

        db.reorder_boards(&[second.id, board.id]).unwrap();
        let ids: Vec<_> = db.list_boards().unwrap().iter().map(|b| b.id).collect();
        assert_eq!(ids, [second.id, board.id]);
    }

    #[test]
    fn feeds_can_be_added_updated_reordered_and_removed() {
        let db = Database::open_in_memory().unwrap();
        let board = db.create_board("Test", None, &[]).unwrap();
        let a = db
            .add_feed(board.id, &new_feed(ProviderId::TikTok, FeedSource::ForYou))
            .unwrap();
        let b = db
            .add_feed(
                board.id,
                &new_feed(ProviderId::Instagram, FeedSource::ForYou),
            )
            .unwrap();
        assert_eq!((a.position, b.position), (0, 1));

        db.reorder_feeds(board.id, &[b.id, a.id]).unwrap();
        let order: Vec<_> = db
            .get_board(board.id)
            .unwrap()
            .feeds
            .iter()
            .map(|f| f.id)
            .collect();
        assert_eq!(order, [b.id, a.id]);

        let mut update = new_feed(ProviderId::TikTok, FeedSource::Following);
        update.title = Some("  ".into());
        update.options.incognito = true;
        update.options.hide_watched = true;
        update.options.min_duration_secs = Some(10);
        let updated = db.update_feed(a.id, &update).unwrap();
        assert_eq!(updated.source, FeedSource::Following);
        assert_eq!(updated.title, None);
        assert_eq!(updated.options, update.options);
        assert_eq!(updated.options.duration_bounds_ms(), (Some(10_000), None));

        db.remove_feed(a.id).unwrap();
        assert_eq!(db.get_board(board.id).unwrap().feeds.len(), 1);
        assert!(db.add_feed(BoardId::new(), &update).is_err());
    }

    #[test]
    fn deleting_an_account_turns_its_feeds_into_guest_feeds() {
        let db = Database::open_in_memory().unwrap();
        let account = db
            .create_account(NewAccount {
                id: AccountId::new(),
                provider: ProviderId::TikTok,
                label: "Me".into(),
                handle: None,
                avatar_url: None,
            })
            .unwrap();
        let mut feed = new_feed(ProviderId::TikTok, FeedSource::ForYou);
        feed.account_id = Some(account.id);
        let board = db.create_board("B", None, &[feed]).unwrap();
        db.delete_account(account.id).unwrap();
        assert_eq!(db.get_board(board.id).unwrap().feeds[0].account_id, None);

        db.delete_board(board.id).unwrap();
        assert!(db.list_boards().unwrap().is_empty());
    }
}
