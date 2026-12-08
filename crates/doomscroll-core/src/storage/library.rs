//! The local library: saved items, collections and watch history.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, Row, params, params_from_iter};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::sql::Json;
use super::{Database, Result};
use crate::engine::SeenIndex;
use crate::error::StorageError;
use crate::ids::{BoardId, CollectionId, FeedId, ItemKey};
use crate::model::FeedItem;
use crate::now_ms;

/// The built-in "Saved" collection.
pub const DEFAULT_COLLECTION: CollectionId = CollectionId::from_uuid(uuid::Uuid::from_u128(0));

/// A named group of saved items.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Collection {
    pub id: CollectionId,
    pub name: String,
    #[ts(type = "number")]
    pub item_count: u64,
    #[ts(type = "number")]
    pub created_at: i64,
}

/// A saved item, listed once however many collections hold it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LibraryEntry {
    pub item: FeedItem,
    /// Every collection the item is saved in, oldest save first.
    pub collections: Vec<CollectionId>,
    /// When it was saved: to the listed collection if the query names one,
    /// otherwise the latest save.
    #[ts(type = "number")]
    pub saved_at: i64,
}

/// One view of an item.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HistoryEntry {
    #[ts(type = "number")]
    pub id: i64,
    pub item: FeedItem,
    #[ts(type = "number")]
    pub watched_at: i64,
    #[ts(type = "number")]
    pub watch_ms: u64,
    pub completed: bool,
    /// The item is in the library (any collection).
    pub saved: bool,
}

/// A finished view reported by the player.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WatchEvent {
    pub item: FeedItem,
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_id: Option<FeedId>,
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub board_id: Option<BoardId>,
    #[ts(type = "number")]
    pub watch_ms: u64,
    pub completed: bool,
}

/// Paging and search options for library listings.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct LibraryQuery {
    /// Full-text search over caption, creator and hashtags.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub search: Option<String>,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collection_id: Option<CollectionId>,
    pub limit: u32,
    pub offset: u32,
}

impl LibraryQuery {
    fn limit(&self) -> i64 {
        i64::from(if self.limit == 0 {
            50
        } else {
            self.limit.min(500)
        })
    }
}

/// Turns free text into a safe FTS5 query: every token becomes a quoted
/// prefix match, so user input can never be parsed as FTS syntax.
fn fts_query(search: &str) -> Option<String> {
    let terms: Vec<String> = search
        .split_whitespace()
        .map(|t| t.trim_start_matches(['#', '@']).replace('"', ""))
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{t}\"*"))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

fn upsert_item(conn: &Connection, item: &FeedItem) -> Result<()> {
    let now = now_ms();
    conn.execute(
        "INSERT INTO items (key, provider, payload, first_seen_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
        params![item.key, item.provider, Json(item), now],
    )?;
    Ok(())
}

fn item_column(row: &Row<'_>) -> rusqlite::Result<FeedItem> {
    let Json(item) = row.get("payload")?;
    Ok(item)
}

impl Database {
    // ----- collections -------------------------------------------------

    pub fn list_collections(&self) -> Result<Vec<Collection>> {
        self.with(|conn| {
            let rows = conn
                .prepare(
                    "SELECT c.id, c.name, c.created_at, count(s.item_key) AS item_count
                     FROM collections c LEFT JOIN saved_items s ON s.collection_id = c.id
                     GROUP BY c.id ORDER BY c.created_at, c.name",
                )?
                .query_map([], |row| {
                    Ok(Collection {
                        id: row.get("id")?,
                        name: row.get("name")?,
                        item_count: u64::try_from(row.get::<_, i64>("item_count")?)
                            .unwrap_or_default(),
                        created_at: row.get("created_at")?,
                    })
                })?
                .collect::<rusqlite::Result<_>>()?;
            Ok(rows)
        })
    }

    pub fn create_collection(&self, name: &str) -> Result<Collection> {
        let id = CollectionId::new();
        let now = now_ms();
        self.with(|conn| {
            conn.execute(
                "INSERT INTO collections (id, name, created_at) VALUES (?1, ?2, ?3)",
                params![id, name.trim(), now],
            )?;
            Ok(())
        })?;
        Ok(Collection {
            id,
            name: name.trim().to_owned(),
            item_count: 0,
            created_at: now,
        })
    }

    pub fn rename_collection(&self, id: CollectionId, name: &str) -> Result<()> {
        self.with(|conn| {
            let changed = conn.execute(
                "UPDATE collections SET name = ?2 WHERE id = ?1",
                params![id, name.trim()],
            )?;
            if changed == 0 {
                return Err(StorageError::NotFound("collection"));
            }
            Ok(())
        })
    }

    /// Deletes a collection and its saves. The default collection is kept.
    pub fn delete_collection(&self, id: CollectionId) -> Result<()> {
        if id == DEFAULT_COLLECTION {
            return Err(StorageError::Invalid(
                "the default collection cannot be deleted".into(),
            ));
        }
        self.with(|conn| {
            conn.execute("DELETE FROM collections WHERE id = ?1", [id])?;
            Ok(())
        })
    }

    // ----- saved items -------------------------------------------------

    /// Saves `item` to a collection (the default one if `None`).
    pub fn save_item(&self, item: &FeedItem, collection: Option<CollectionId>) -> Result<()> {
        let collection = collection.unwrap_or(DEFAULT_COLLECTION);
        self.transaction(|tx| {
            upsert_item(tx, item)?;
            tx.execute(
                "INSERT INTO saved_items (item_key, collection_id, saved_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT DO NOTHING",
                params![item.key, collection, now_ms()],
            )?;
            Ok(())
        })
    }

    /// Removes `key` from one collection, or from all if `None`.
    pub fn unsave_item(&self, key: &ItemKey, collection: Option<CollectionId>) -> Result<()> {
        self.with(|conn| {
            match collection {
                Some(collection) => conn.execute(
                    "DELETE FROM saved_items WHERE item_key = ?1 AND collection_id = ?2",
                    params![key, collection],
                )?,
                None => conn.execute("DELETE FROM saved_items WHERE item_key = ?1", [key])?,
            };
            Ok(())
        })
    }

    /// Which of `keys` are saved in any collection.
    pub fn saved_keys(&self, keys: &[ItemKey]) -> Result<HashSet<ItemKey>> {
        if keys.is_empty() {
            return Ok(HashSet::new());
        }
        self.with(|conn| {
            let placeholders = vec!["?"; keys.len()].join(",");
            let sql = format!(
                "SELECT DISTINCT item_key FROM saved_items WHERE item_key IN ({placeholders})"
            );
            let set = conn
                .prepare(&sql)?
                .query_map(params_from_iter(keys), |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            Ok(set)
        })
    }

    pub fn list_saved(&self, query: &LibraryQuery) -> Result<Vec<LibraryEntry>> {
        let search = query.search.as_deref().and_then(fts_query);
        self.with(|conn| {
            let sql = format!(
                "SELECT i.payload,
                        json_group_array(s.collection_id ORDER BY s.saved_at, s.collection_id)
                            AS collections,
                        max(CASE WHEN ?1 IS NULL OR s.collection_id = ?1 THEN s.saved_at END)
                            AS saved_at
                 FROM saved_items s JOIN items i ON i.key = s.item_key
                 WHERE (?1 IS NULL OR i.key IN
                        (SELECT item_key FROM saved_items WHERE collection_id = ?1))
                 {}
                 GROUP BY i.key
                 ORDER BY saved_at DESC, i.key LIMIT ?3 OFFSET ?4",
                if search.is_some() {
                    "AND i.key IN (SELECT key FROM items_fts WHERE items_fts MATCH ?2)"
                } else {
                    "AND ?2 IS NULL"
                }
            );
            let entries = conn
                .prepare(&sql)?
                .query_map(
                    params![
                        query.collection_id,
                        search,
                        query.limit(),
                        i64::from(query.offset)
                    ],
                    |row| {
                        let Json(collections) = row.get("collections")?;
                        Ok(LibraryEntry {
                            item: item_column(row)?,
                            collections,
                            saved_at: row.get("saved_at")?,
                        })
                    },
                )?
                .collect::<rusqlite::Result<_>>()?;
            Ok(entries)
        })
    }

    // ----- history -----------------------------------------------------

    pub fn record_watch(&self, event: &WatchEvent) -> Result<()> {
        self.transaction(|tx| {
            upsert_item(tx, &event.item)?;
            tx.execute(
                "INSERT INTO history (item_key, provider, feed_id, board_id, watched_at, watch_ms, completed)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    event.item.key,
                    event.item.provider,
                    event.feed_id,
                    event.board_id,
                    now_ms(),
                    i64::try_from(event.watch_ms).unwrap_or(i64::MAX),
                    event.completed,
                ],
            )?;
            Ok(())
        })
    }

    pub fn has_watched(&self, key: &ItemKey) -> Result<bool> {
        self.with(|conn| {
            Ok(conn
                .query_row(
                    "SELECT 1 FROM history WHERE item_key = ?1 LIMIT 1",
                    [key],
                    |_| Ok(()),
                )
                .optional()?
                .is_some())
        })
    }

    pub fn list_history(&self, query: &LibraryQuery) -> Result<Vec<HistoryEntry>> {
        let search = query.search.as_deref().and_then(fts_query);
        self.with(|conn| {
            let sql = format!(
                "SELECT h.id, h.watched_at, h.watch_ms, h.completed, i.payload,
                        EXISTS (SELECT 1 FROM saved_items s WHERE s.item_key = h.item_key)
                            AS saved
                 FROM history h JOIN items i ON i.key = h.item_key
                 WHERE {}
                 ORDER BY h.watched_at DESC, h.id DESC LIMIT ?2 OFFSET ?3",
                if search.is_some() {
                    "i.key IN (SELECT key FROM items_fts WHERE items_fts MATCH ?1)"
                } else {
                    "?1 IS NULL"
                }
            );
            let entries = conn
                .prepare(&sql)?
                .query_map(
                    params![search, query.limit(), i64::from(query.offset)],
                    |row| {
                        let watch_ms: i64 = row.get("watch_ms")?;
                        Ok(HistoryEntry {
                            id: row.get("id")?,
                            item: item_column(row)?,
                            watched_at: row.get("watched_at")?,
                            watch_ms: u64::try_from(watch_ms).unwrap_or_default(),
                            completed: row.get("completed")?,
                            saved: row.get("saved")?,
                        })
                    },
                )?
                .collect::<rusqlite::Result<_>>()?;
            Ok(entries)
        })
    }

    pub fn delete_history_entry(&self, id: i64) -> Result<()> {
        self.with(|conn| {
            conn.execute("DELETE FROM history WHERE id = ?1", [id])?;
            Ok(())
        })?;
        self.prune_orphan_items()
    }

    /// Deletes the views watched at or after `since_ms` (e.g. "the last
    /// hour"), or the whole history if `None`.
    pub fn clear_history(&self, since_ms: Option<i64>) -> Result<()> {
        self.with(|conn| {
            conn.execute(
                "DELETE FROM history WHERE ?1 IS NULL OR watched_at >= ?1",
                [since_ms],
            )?;
            Ok(())
        })?;
        self.prune_orphan_items()
    }

    /// Deletes the views watched before `before_ms`, for the retention setting.
    pub fn prune_history(&self, before_ms: i64) -> Result<()> {
        self.with(|conn| {
            conn.execute("DELETE FROM history WHERE watched_at < ?1", [before_ms])?;
            Ok(())
        })?;
        self.prune_orphan_items()
    }

    /// Removes cached item metadata that is neither saved nor in history.
    fn prune_orphan_items(&self) -> Result<()> {
        self.with(|conn| {
            conn.execute(
                "DELETE FROM items WHERE key NOT IN (SELECT item_key FROM history)
                 AND key NOT IN (SELECT item_key FROM saved_items)",
                [],
            )?;
            Ok(())
        })
    }
}

impl SeenIndex for Database {
    fn has_seen(&self, key: &ItemKey) -> bool {
        self.has_watched(key).unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ids::ProviderId;
    use crate::model::fixtures::video_item;

    fn watch(db: &Database, item: &FeedItem) {
        db.record_watch(&WatchEvent {
            item: item.clone(),
            feed_id: None,
            board_id: None,
            watch_ms: 4_000,
            completed: false,
        })
        .unwrap();
    }

    #[test]
    fn saves_items_into_collections() {
        let db = Database::open_in_memory().unwrap();
        let a = video_item(ProviderId::TikTok, "a");
        let b = video_item(ProviderId::YouTube, "b");
        let cooking = db.create_collection("Cooking").unwrap();

        db.save_item(&a, None).unwrap();
        db.save_item(&a, None).unwrap(); // idempotent
        db.save_item(&b, Some(cooking.id)).unwrap();

        let collections = db.list_collections().unwrap();
        assert_eq!(collections.len(), 2);
        assert_eq!(collections[0].id, DEFAULT_COLLECTION);
        assert_eq!(collections[0].item_count, 1);

        let all = db.list_saved(&LibraryQuery::default()).unwrap();
        assert_eq!(all.len(), 2);
        let only = db
            .list_saved(&LibraryQuery {
                collection_id: Some(cooking.id),
                ..LibraryQuery::default()
            })
            .unwrap();
        assert_eq!(only.len(), 1);
        assert_eq!(only[0].item, b);
        assert_eq!(only[0].collections, [cooking.id]);

        // An item in two collections is listed once, with both.
        db.save_item(&a, Some(cooking.id)).unwrap();
        let all = db.list_saved(&LibraryQuery::default()).unwrap();
        assert_eq!(all.len(), 2);
        let entry = all.iter().find(|e| e.item == a).unwrap();
        assert_eq!(entry.collections, [DEFAULT_COLLECTION, cooking.id]);
        let in_cooking = db
            .list_saved(&LibraryQuery {
                collection_id: Some(cooking.id),
                ..LibraryQuery::default()
            })
            .unwrap();
        assert_eq!(in_cooking.len(), 2);
        assert!(
            in_cooking
                .iter()
                .all(|e| e.collections.contains(&cooking.id))
        );
        db.unsave_item(&a.key, Some(cooking.id)).unwrap();

        let saved = db
            .saved_keys(&[a.key.clone(), ItemKey::new(ProviderId::TikTok, "zzz")])
            .unwrap();
        assert_eq!(saved, HashSet::from([a.key.clone()]));

        db.unsave_item(&a.key, None).unwrap();
        assert_eq!(db.list_saved(&LibraryQuery::default()).unwrap().len(), 1);

        db.delete_collection(cooking.id).unwrap();
        assert!(db.list_saved(&LibraryQuery::default()).unwrap().is_empty());
        assert!(db.delete_collection(DEFAULT_COLLECTION).is_err());
    }

    #[test]
    fn full_text_search_matches_caption_author_and_hashtags() {
        let db = Database::open_in_memory().unwrap();
        let mut pasta = video_item(ProviderId::TikTok, "1");
        pasta.caption = "Crème brûlée in five minutes".into();
        pasta.hashtags = vec!["dessert".into()];
        let mut cat = video_item(ProviderId::Instagram, "2");
        cat.caption = "Cat vs cucumber".into();
        db.save_item(&pasta, None).unwrap();
        db.save_item(&cat, None).unwrap();

        let search = |q: &str| {
            db.list_saved(&LibraryQuery {
                search: Some(q.into()),
                ..LibraryQuery::default()
            })
            .unwrap()
            .into_iter()
            .map(|e| e.item.id)
            .collect::<Vec<_>>()
        };
        assert_eq!(search("creme"), ["1"]); // diacritics are folded
        assert_eq!(search("#dess"), ["1"]); // prefix + hashtag
        assert_eq!(search("@creator_2"), ["2"]);
        assert_eq!(search("\"cucumber)"), ["2"]); // FTS syntax is neutralized
        assert!(search("cucumber dessert").is_empty()); // terms are ANDed
        assert!(search("nothing").is_empty());
        assert_eq!(search("   ").len(), 2); // empty search lists everything
    }

    #[test]
    fn history_records_views_and_prunes_items() {
        let db = Database::open_in_memory().unwrap();
        let item = video_item(ProviderId::TikTok, "1");
        assert!(!db.has_seen(&item.key));
        watch(&db, &item);
        watch(&db, &item);
        assert!(db.has_seen(&item.key));

        let history = db.list_history(&LibraryQuery::default()).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].watch_ms, 4_000);
        assert!(!history[0].saved);
        db.save_item(&item, None).unwrap();
        assert!(db.list_history(&LibraryQuery::default()).unwrap()[0].saved);
        db.unsave_item(&item.key, None).unwrap();

        db.delete_history_entry(history[0].id).unwrap();
        assert_eq!(db.list_history(&LibraryQuery::default()).unwrap().len(), 1);

        db.clear_history(None).unwrap();
        assert!(
            db.list_history(&LibraryQuery::default())
                .unwrap()
                .is_empty()
        );
        assert!(!db.has_seen(&item.key));
        let items: i64 = db
            .with(|c| Ok(c.query_row("SELECT count(*) FROM items", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(items, 0);
    }

    #[test]
    fn clears_recent_history_and_prunes_old_history() {
        let db = Database::open_in_memory().unwrap();
        for (id, at) in [("old", 1_000), ("mid", 2_000), ("new", 3_000)] {
            watch(&db, &video_item(ProviderId::TikTok, id));
            db.with(|c| {
                c.execute(
                    "UPDATE history SET watched_at = ?1 WHERE item_key = ?2",
                    params![at, format!("tiktok:{id}")],
                )?;
                Ok(())
            })
            .unwrap();
        }
        let ids = |db: &Database| {
            db.list_history(&LibraryQuery::default())
                .unwrap()
                .into_iter()
                .map(|e| e.item.id)
                .collect::<Vec<_>>()
        };
        assert_eq!(ids(&db), ["new", "mid", "old"]);

        db.clear_history(Some(3_000)).unwrap();
        assert_eq!(ids(&db), ["mid", "old"]);
        db.prune_history(2_000).unwrap();
        assert_eq!(ids(&db), ["mid"]);
    }

    #[test]
    fn saved_items_survive_history_clearing() {
        let db = Database::open_in_memory().unwrap();
        let item = video_item(ProviderId::TikTok, "1");
        watch(&db, &item);
        db.save_item(&item, None).unwrap();
        db.clear_history(None).unwrap();
        assert_eq!(db.list_saved(&LibraryQuery::default()).unwrap().len(), 1);
    }
}
