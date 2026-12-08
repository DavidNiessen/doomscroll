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

/// All migrations, in order.
pub fn migrations() -> Migrations<'static> {
    Migrations::new(vec![M::up(V1_INITIAL)])
}

#[cfg(test)]
mod tests {
    #[test]
    fn migrations_are_valid() {
        assert!(super::migrations().validate().is_ok());
    }
}
