//! Database schema migrations.
//!
//! Migrations are append-only: never edit a migration that has shipped,
//! add a new one instead. The schema version is tracked in SQLite's
//! `user_version` pragma.

use rusqlite_migration::{M, Migrations};

const V1_INITIAL: &str = r"
CREATE TABLE accounts (
    id            TEXT PRIMARY KEY NOT NULL,
    provider      TEXT NOT NULL,
    label         TEXT NOT NULL,
    handle        TEXT,
    avatar_url    TEXT,
    status        TEXT NOT NULL DEFAULT 'active',
    created_at    INTEGER NOT NULL,
    last_used_at  INTEGER
);

CREATE TABLE boards (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL,
    icon        TEXT,
    position    INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE TABLE feeds (
    id          TEXT PRIMARY KEY NOT NULL,
    board_id    TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    provider    TEXT NOT NULL,
    source      TEXT NOT NULL,
    account_id  TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    title       TEXT,
    position    INTEGER NOT NULL,
    options     TEXT NOT NULL DEFAULT '{}',
    created_at  INTEGER NOT NULL
);
CREATE INDEX feeds_board ON feeds(board_id, position);

-- Metadata of items the user watched or saved (the full FeedItem as JSON).
CREATE TABLE items (
    key            TEXT PRIMARY KEY NOT NULL,
    provider       TEXT NOT NULL,
    payload        TEXT NOT NULL,
    first_seen_at  INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
);

CREATE VIRTUAL TABLE items_fts USING fts5(
    key UNINDEXED,
    caption,
    author,
    hashtags,
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER items_fts_insert AFTER INSERT ON items BEGIN
    INSERT INTO items_fts (key, caption, author, hashtags) VALUES (
        new.key,
        json_extract(new.payload, '$.caption'),
        json_extract(new.payload, '$.author.handle') || ' ' ||
            coalesce(json_extract(new.payload, '$.author.displayName'), ''),
        (SELECT coalesce(group_concat(value, ' '), '') FROM json_each(new.payload, '$.hashtags'))
    );
END;

CREATE TRIGGER items_fts_update AFTER UPDATE OF payload ON items BEGIN
    DELETE FROM items_fts WHERE key = old.key;
    INSERT INTO items_fts (key, caption, author, hashtags) VALUES (
        new.key,
        json_extract(new.payload, '$.caption'),
        json_extract(new.payload, '$.author.handle') || ' ' ||
            coalesce(json_extract(new.payload, '$.author.displayName'), ''),
        (SELECT coalesce(group_concat(value, ' '), '') FROM json_each(new.payload, '$.hashtags'))
    );
END;

CREATE TRIGGER items_fts_delete AFTER DELETE ON items BEGIN
    DELETE FROM items_fts WHERE key = old.key;
END;

CREATE TABLE collections (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
);
-- The built-in default collection every save goes to unless chosen otherwise.
INSERT INTO collections (id, name, created_at) VALUES ('00000000-0000-0000-0000-000000000000', 'Saved', 0);

CREATE TABLE saved_items (
    item_key       TEXT NOT NULL REFERENCES items(key) ON DELETE CASCADE,
    collection_id  TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    saved_at       INTEGER NOT NULL,
    PRIMARY KEY (item_key, collection_id)
);
CREATE INDEX saved_items_time ON saved_items(saved_at DESC);

CREATE TABLE history (
    id          INTEGER PRIMARY KEY,
    item_key    TEXT NOT NULL REFERENCES items(key) ON DELETE CASCADE,
    provider    TEXT NOT NULL,
    feed_id     TEXT,
    board_id    TEXT,
    watched_at  INTEGER NOT NULL,
    watch_ms    INTEGER NOT NULL DEFAULT 0,
    completed   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX history_item ON history(item_key);
CREATE INDEX history_time ON history(watched_at DESC);

CREATE TABLE filter_rules (
    id          TEXT PRIMARY KEY NOT NULL,
    kind        TEXT NOT NULL,
    value       TEXT NOT NULL,
    provider    TEXT,
    created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX filter_rules_unique ON filter_rules(kind, value, coalesce(provider, ''));

CREATE TABLE settings (
    key    TEXT PRIMARY KEY NOT NULL,
    value  TEXT NOT NULL
);

-- Foreground app time, recorded by the UI in short segments.
CREATE TABLE usage_sessions (
    id          INTEGER PRIMARY KEY,
    started_at  INTEGER NOT NULL,
    ended_at    INTEGER NOT NULL,
    board_id    TEXT
);
CREATE INDEX usage_sessions_time ON usage_sessions(started_at);
";

/// Hiding watched videos and the shortest and longest video moved from the
/// app settings, where they applied to every feed, into each feed's options.
/// Every feed keeps the rules it had, and the settings forget them.
const V2_PER_FEED_RULES: &str = r"
UPDATE feeds SET options = json_set(options, '$.hideWatched', json('true'))
WHERE json_valid(options)
  AND (SELECT json_extract(value, '$.feed.hideWatched') FROM settings
       WHERE key = 'app' AND json_valid(value)) = 1;

UPDATE feeds SET options = json_set(options, '$.minDurationSecs',
    (SELECT json_extract(value, '$.feed.minDurationSecs') FROM settings
     WHERE key = 'app' AND json_valid(value)))
WHERE json_valid(options)
  AND (SELECT json_extract(value, '$.feed.minDurationSecs') FROM settings
       WHERE key = 'app' AND json_valid(value)) IS NOT NULL;

UPDATE feeds SET options = json_set(options, '$.maxDurationSecs',
    (SELECT json_extract(value, '$.feed.maxDurationSecs') FROM settings
     WHERE key = 'app' AND json_valid(value)))
WHERE json_valid(options)
  AND (SELECT json_extract(value, '$.feed.maxDurationSecs') FROM settings
       WHERE key = 'app' AND json_valid(value)) IS NOT NULL;

UPDATE settings
SET value = json_remove(value, '$.feed.hideWatched', '$.feed.minDurationSecs',
    '$.feed.maxDurationSecs')
WHERE key = 'app' AND json_valid(value);
";

/// All migrations, in order.
pub fn migrations() -> Migrations<'static> {
    Migrations::new(vec![M::up(V1_INITIAL), M::up(V2_PER_FEED_RULES)])
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;
    use serde_json::{Value, json};

    use super::migrations;

    #[test]
    fn migrations_are_valid() {
        assert!(migrations().validate().is_ok());
    }

    /// A database at `version` with one board holding a feed per `options`.
    fn database_at(version: usize, settings: Option<&Value>, options: &[&str]) -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_version(&mut conn, version).unwrap();
        conn.execute(
            "INSERT INTO boards (id, name, position, created_at, updated_at)
             VALUES ('b', 'Board', 0, 0, 0)",
            [],
        )
        .unwrap();
        for (index, options) in options.iter().enumerate() {
            conn.execute(
                "INSERT INTO feeds (id, board_id, provider, source, position, options, created_at)
                 VALUES (?1, 'b', 'tiktok', '{\"kind\":\"forYou\"}', ?2, ?3, 0)",
                (format!("f{index}"), i64::try_from(index).unwrap(), options),
            )
            .unwrap();
        }
        if let Some(settings) = settings {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('app', ?1)",
                [settings.to_string()],
            )
            .unwrap();
        }
        conn
    }

    fn feed_options(conn: &Connection) -> Vec<Value> {
        conn.prepare("SELECT options FROM feeds ORDER BY position")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|options| serde_json::from_str(&options.unwrap()).unwrap())
            .collect()
    }

    fn app_settings(conn: &Connection) -> Value {
        let raw: String = conn
            .query_row("SELECT value FROM settings WHERE key = 'app'", [], |row| {
                row.get(0)
            })
            .unwrap();
        serde_json::from_str(&raw).unwrap()
    }

    #[test]
    fn v2_moves_the_feed_rules_from_the_settings_into_every_feed() {
        let settings = json!({
            "theme": "dark",
            "feed": {
                "hideWatched": true,
                "dedupeAcrossFeeds": false,
                "hideSponsored": true,
                "minDurationSecs": 10,
                "maxDurationSecs": 90
            }
        });
        let mut conn = database_at(
            1,
            Some(&settings),
            &[r#"{"incognito":true,"playbackRate":1.5}"#, "{}"],
        );
        migrations().to_latest(&mut conn).unwrap();

        assert_eq!(
            feed_options(&conn),
            [
                json!({
                    "incognito": true,
                    "playbackRate": 1.5,
                    "hideWatched": true,
                    "minDurationSecs": 10,
                    "maxDurationSecs": 90
                }),
                json!({ "hideWatched": true, "minDurationSecs": 10, "maxDurationSecs": 90 }),
            ]
        );
        assert_eq!(
            app_settings(&conn),
            json!({
                "theme": "dark",
                "feed": { "dedupeAcrossFeeds": false, "hideSponsored": true }
            })
        );
    }

    #[test]
    fn v2_leaves_feeds_alone_when_the_settings_set_no_feed_rules() {
        let settings = json!({ "feed": { "hideWatched": false, "maxDurationSecs": 60 } });
        let mut conn = database_at(1, Some(&settings), &[r#"{"incognito":false}"#]);
        migrations().to_latest(&mut conn).unwrap();
        assert_eq!(
            feed_options(&conn),
            [json!({ "incognito": false, "maxDurationSecs": 60 })]
        );
        assert_eq!(app_settings(&conn), json!({ "feed": {} }));

        let mut fresh = database_at(1, None, &["{}"]);
        migrations().to_latest(&mut fresh).unwrap();
        assert_eq!(feed_options(&fresh), [json!({})]);
    }
}
