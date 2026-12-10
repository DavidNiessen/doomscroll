//! Local persistence backed by SQLite.
//!
//! All data stays on the user's device. The [`Database`] type is cheap to
//! share (`Arc<Database>`); every method locks a single connection, which is
//! plenty for a desktop/mobile app and keeps transactions simple.

mod accounts;
mod boards;
mod filters;
mod library;
mod migrations;
mod settings;
mod sql;
mod stats;

use std::path::Path;

use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension, Transaction};
use serde::Serialize;
use serde::de::DeserializeOwned;

pub use self::accounts::{Account, AccountStatus, NewAccount};
pub use self::boards::{Board, Feed, FeedOptions, NewFeed};
pub use self::library::{
    Collection, DEFAULT_COLLECTION, HistoryEntry, LibraryEntry, LibraryQuery, WatchEvent,
};
pub use self::settings::{
    AppSettings, AudioFocus, FeedSettings, KeyBinding, MediaSettings, PlaybackSettings,
    PrivacySettings, ShortcutSettings, Theme, TitleBar, UpdateSettings, VideoQuality,
    WellbeingSettings,
};
pub use self::stats::{CreatorStat, DayUsage, ProviderUsage, UsageStats};
use crate::error::StorageError;

pub type Result<T> = std::result::Result<T, StorageError>;

/// Handle to the Doomscroll database.
#[derive(Debug)]
pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    /// Opens (or creates) the database at `path` and migrates it.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        Self::init(conn)
    }

    /// Opens a fresh in-memory database (tests, incognito previews).
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        migrations::migrations().to_latest(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Runs `f` with exclusive access to the connection.
    fn with<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        f(&self.conn.lock())
    }

    /// Runs `f` inside a transaction that is committed if `f` succeeds.
    fn transaction<T>(&self, f: impl FnOnce(&Transaction<'_>) -> Result<T>) -> Result<T> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let value = f(&tx)?;
        tx.commit()?;
        Ok(value)
    }

    /// Reads a JSON value stored under `key` in the settings table.
    fn get_json<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        self.with(|conn| {
            let raw: Option<String> = conn
                .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                    row.get(0)
                })
                .optional()?;
            raw.map(|raw| serde_json::from_str(&raw).map_err(Into::into))
                .transpose()
        })
    }

    fn set_json<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let raw = serde_json::to_string(value)?;
        self.with(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, raw),
            )?;
            Ok(())
        })
    }

    /// Deletes everything except settings: history, library, boards, accounts.
    pub fn wipe_user_data(&self) -> Result<()> {
        self.transaction(|tx| {
            tx.execute_batch(
                "DELETE FROM history;
                 DELETE FROM saved_items;
                 DELETE FROM collections WHERE id != '00000000-0000-0000-0000-000000000000';
                 DELETE FROM items;
                 DELETE FROM usage_sessions;
                 DELETE FROM feeds;
                 DELETE FROM boards;
                 DELETE FROM accounts;
                 DELETE FROM filter_rules;",
            )?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_and_migrates_on_disk() {
        let dir = std::env::temp_dir().join(format!("doomscroll-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("db.sqlite");
        {
            let db = Database::open(&path).unwrap();
            db.set_json("k", &42).unwrap();
        }
        let db = Database::open(&path).unwrap();
        assert_eq!(db.get_json::<i32>("k").unwrap(), Some(42));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
