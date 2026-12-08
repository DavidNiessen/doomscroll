//! A block disk cache for media bytes.
//!
//! Every resource lives in its own directory, named after the SHA-1 of its
//! cache key:
//!
//! ```text
//! <root>/<sha1>/meta.json   length, content type and block size
//! <root>/<sha1>/<n>.blk     block n: `block_size` bytes, the last may be shorter
//! ```
//!
//! Files are written under a temporary name and then renamed, so a crash
//! never leaves a partial block under its real name. The index of what is on
//! disk is kept in memory and rebuilt from the directory when the cache is
//! opened. Once the cache grows past its capacity, whole resources are
//! evicted, least recently used first.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};

const META_FILE: &str = "meta.json";
const BLOCK_EXTENSION: &str = "blk";
const TEMP_EXTENSION: &str = "tmp";

/// What the cache knows about a resource as a whole.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Meta {
    /// Total length in bytes.
    pub length: u64,
    /// The content type the CDN reported, unvalidated.
    pub content_type: Option<String>,
}

/// `meta.json`. The block size is stored so a cache written with another
/// block size is discarded instead of misread.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredMeta {
    length: u64,
    content_type: Option<String>,
    block_size: u64,
}

#[derive(Debug, Default)]
struct Entry {
    meta: Option<Meta>,
    blocks: BTreeSet<u64>,
    bytes: u64,
    last_used: u64,
}

#[derive(Debug, Default)]
struct State {
    entries: HashMap<String, Entry>,
    total: u64,
    clock: u64,
}

impl State {
    fn touch(&mut self, id: &str) -> Option<&mut Entry> {
        self.clock += 1;
        let clock = self.clock;
        let entry = self.entries.get_mut(id)?;
        entry.last_used = clock;
        Some(entry)
    }

    fn entry(&mut self, id: &str) -> &mut Entry {
        self.clock += 1;
        let clock = self.clock;
        let entry = self.entries.entry(id.to_owned()).or_default();
        entry.last_used = clock;
        entry
    }

    fn forget(&mut self, id: &str) {
        if let Some(entry) = self.entries.remove(id) {
            self.total -= entry.bytes;
        }
    }

    fn forget_block(&mut self, id: &str, index: u64, length: u64) {
        if let Some(entry) = self.entries.get_mut(id)
            && entry.blocks.remove(&index)
        {
            entry.bytes -= length;
            self.total -= length;
        }
    }

    /// Removes least recently used entries, never `keep`, until the total
    /// fits `capacity`. Returns the ids whose directories must be deleted.
    fn evict(&mut self, capacity: u64, keep: Option<&str>) -> Vec<String> {
        if self.total <= capacity {
            return Vec::new();
        }
        let mut candidates: Vec<_> = self
            .entries
            .iter()
            .filter(|(id, _)| Some(id.as_str()) != keep)
            .map(|(id, entry)| (entry.last_used, id.clone()))
            .collect();
        candidates.sort_unstable();
        let mut victims = Vec::new();
        for (_, id) in candidates {
            if self.total <= capacity {
                break;
            }
            self.forget(&id);
            victims.push(id);
        }
        victims
    }
}

/// A size-capped cache of fixed-size blocks of media resources.
#[derive(Debug)]
pub struct DiskCache {
    root: PathBuf,
    block_size: u64,
    capacity: AtomicU64,
    state: Mutex<State>,
}

impl DiskCache {
    /// Opens (or creates) the cache in `root`, dropping anything on disk
    /// that is incomplete, corrupt or written with another block size, and
    /// evicting down to `capacity` bytes.
    ///
    /// # Panics
    ///
    /// If `block_size` is zero.
    pub async fn open(root: PathBuf, capacity: u64, block_size: u64) -> io::Result<Self> {
        assert!(block_size > 0, "the block size must not be zero");
        let scan_root = root.clone();
        let mut state = tokio::task::spawn_blocking(move || scan(&scan_root, block_size))
            .await
            .map_err(io::Error::other)??;
        let victims = state.evict(capacity, None);
        let cache = Self {
            root,
            block_size,
            capacity: AtomicU64::new(capacity),
            state: Mutex::new(state),
        };
        cache.delete_entries(victims).await;
        Ok(cache)
    }

    /// Changes the size limit, evicting at once if the cache is now too big.
    pub async fn set_capacity(&self, capacity: u64) {
        self.capacity.store(capacity, Ordering::Relaxed);
        let victims = self.lock().evict(capacity, None);
        self.delete_entries(victims).await;
    }

    /// The bytes currently stored.
    pub fn size(&self) -> u64 {
        self.lock().total
    }

    /// What is known about `key`, marking it as recently used.
    pub fn meta(&self, key: &str) -> Option<Meta> {
        self.lock().touch(&entry_id(key))?.meta.clone()
    }

    /// Records the resource's length and type. If the length changed, the
    /// resource behind the key is different now and its blocks are dropped.
    ///
    /// The in-memory index is updated even if writing `meta.json` fails, so
    /// a full or read-only disk degrades to an uncached session instead of
    /// breaking playback; the error is still returned for logging.
    pub async fn set_meta(&self, key: &str, meta: Meta) -> io::Result<()> {
        let id = entry_id(key);
        let dir = self.root.join(&id);
        let changed = {
            let mut state = self.lock();
            let entry = state.entry(&id);
            let changed = entry
                .meta
                .as_ref()
                .is_some_and(|old| old.length != meta.length);
            let dropped = if changed {
                entry.blocks.clear();
                std::mem::take(&mut entry.bytes)
            } else {
                0
            };
            entry.meta = Some(meta.clone());
            state.total -= dropped;
            changed
        };
        if changed {
            remove_dir(&dir).await;
        }
        let stored = StoredMeta {
            length: meta.length,
            content_type: meta.content_type,
            block_size: self.block_size,
        };
        let json = serde_json::to_vec(&stored).map_err(io::Error::other)?;
        tokio::fs::create_dir_all(&dir).await?;
        write_atomically(&dir.join(META_FILE), &json).await
    }

    /// Whether block `index` of `key` is stored.
    pub fn has_block(&self, key: &str, index: u64) -> bool {
        self.lock()
            .entries
            .get(&entry_id(key))
            .is_some_and(|entry| entry.blocks.contains(&index))
    }

    /// Reads block `index` of `key`. A block that is missing, or whose file
    /// vanished or has the wrong size, reads as `None` and is forgotten.
    pub async fn read_block(&self, key: &str, index: u64) -> Option<Vec<u8>> {
        let id = entry_id(key);
        let expected = {
            let mut state = self.lock();
            let block_size = self.block_size;
            let entry = state.touch(&id)?;
            if !entry.blocks.contains(&index) {
                return None;
            }
            block_length(entry.meta.as_ref()?.length, block_size, index)?
        };
        match tokio::fs::read(self.block_path(&id, index)).await {
            Ok(data) if data.len() as u64 == expected => Some(data),
            Ok(_) => {
                tracing::warn!("dropping a media cache block with the wrong size");
                self.lock().forget_block(&id, index, expected);
                None
            }
            Err(error) => {
                if error.kind() != io::ErrorKind::NotFound {
                    tracing::warn!(%error, "could not read a media cache block");
                }
                self.lock().forget_block(&id, index, expected);
                None
            }
        }
    }

    /// Stores block `index` of `key`. The metadata must be set first, and
    /// `data` must be exactly as long as that block.
    pub async fn write_block(&self, key: &str, index: u64, data: &[u8]) -> io::Result<()> {
        let id = entry_id(key);
        let length = self
            .lock()
            .entries
            .get(&id)
            .and_then(|entry| entry.meta.as_ref())
            .map(|meta| meta.length)
            .ok_or_else(|| invalid("the media length is not known yet"))?;
        let expected = block_length(length, self.block_size, index)
            .ok_or_else(|| invalid("the block is outside the media"))?;
        if data.len() as u64 != expected {
            return Err(invalid("the block has the wrong size"));
        }

        let path = self.block_path(&id, index);
        tokio::fs::create_dir_all(path.parent().unwrap_or(&self.root)).await?;
        write_atomically(&path, data).await?;

        let (victims, current) = {
            let mut state = self.lock();
            state.clock += 1;
            let clock = state.clock;
            // The entry may have been evicted or replaced by a resource of
            // another length while the file was written.
            let current = match state.entries.get_mut(&id) {
                Some(entry)
                    if entry
                        .meta
                        .as_ref()
                        .is_some_and(|meta| meta.length == length) =>
                {
                    entry.last_used = clock;
                    if entry.blocks.insert(index) {
                        entry.bytes += expected;
                        state.total += expected;
                    }
                    true
                }
                _ => false,
            };
            (
                state.evict(self.capacity.load(Ordering::Relaxed), Some(&id)),
                current,
            )
        };
        if !current {
            let _ = tokio::fs::remove_file(&path).await;
        }
        self.delete_entries(victims).await;
        Ok(())
    }

    /// Deletes everything.
    pub async fn clear(&self) -> io::Result<()> {
        let ids: Vec<_> = {
            let mut state = self.lock();
            let ids = state.entries.drain().map(|(id, _)| id).collect();
            state.total = 0;
            ids
        };
        self.delete_entries(ids).await;
        Ok(())
    }

    fn block_path(&self, id: &str, index: u64) -> PathBuf {
        self.root
            .join(id)
            .join(format!("{index}.{BLOCK_EXTENSION}"))
    }

    async fn delete_entries(&self, ids: Vec<String>) {
        for id in ids {
            remove_dir(&self.root.join(id)).await;
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// The directory name for a cache key: keys are arbitrary text, so they are
/// hashed into a fixed, path-safe form.
fn entry_id(key: &str) -> String {
    hex::encode(Sha1::digest(key.as_bytes()))
}

/// The length of block `index` of a resource, or `None` past its end.
pub(crate) fn block_length(length: u64, block_size: u64, index: u64) -> Option<u64> {
    let start = index.checked_mul(block_size)?;
    (start < length).then(|| block_size.min(length - start))
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

async fn write_atomically(path: &Path, data: &[u8]) -> io::Result<()> {
    let temp = path.with_extension(format!(
        "{}.{TEMP_EXTENSION}",
        uuid::Uuid::new_v4().simple()
    ));
    tokio::fs::write(&temp, data).await?;
    if let Err(error) = tokio::fs::rename(&temp, path).await {
        let _ = tokio::fs::remove_file(&temp).await;
        return Err(error);
    }
    Ok(())
}

async fn remove_dir(dir: &Path) {
    if let Err(error) = tokio::fs::remove_dir_all(dir).await
        && error.kind() != io::ErrorKind::NotFound
    {
        tracing::warn!(%error, "could not delete a media cache entry");
    }
}

/// Rebuilds the index from disk, deleting whatever cannot be trusted.
fn scan(root: &Path, block_size: u64) -> io::Result<State> {
    fs::create_dir_all(root)?;
    let mut found = Vec::new();
    for item in fs::read_dir(root)? {
        let item = item?;
        let path = item.path();
        let is_entry = item.file_type()?.is_dir()
            && item.file_name().to_str().is_some_and(|name| {
                name.len() == 40 && name.bytes().all(|b| b.is_ascii_hexdigit())
            });
        let scanned = if is_entry {
            scan_entry(&path, block_size)
        } else {
            None
        };
        match scanned {
            Some((entry, modified)) => {
                found.push((
                    modified,
                    item.file_name().to_string_lossy().into_owned(),
                    entry,
                ));
            }
            None => remove_path(&path),
        }
    }

    // Oldest first, so the clock orders entries by when they were last written.
    found.sort_by_key(|(modified, _, _)| *modified);
    let mut state = State::default();
    for (_, id, mut entry) in found {
        state.clock += 1;
        entry.last_used = state.clock;
        state.total += entry.bytes;
        state.entries.insert(id, entry);
    }
    Ok(state)
}

/// Reads one entry directory, deleting stray and invalid files. `None` means
/// the whole entry is unusable.
fn scan_entry(dir: &Path, block_size: u64) -> Option<(Entry, SystemTime)> {
    let stored: StoredMeta = serde_json::from_slice(&fs::read(dir.join(META_FILE)).ok()?).ok()?;
    if stored.block_size != block_size {
        return None;
    }
    let mut entry = Entry {
        meta: Some(Meta {
            length: stored.length,
            content_type: stored.content_type,
        }),
        ..Entry::default()
    };
    let mut modified = SystemTime::UNIX_EPOCH;
    for item in fs::read_dir(dir).ok()? {
        let Ok(item) = item else { continue };
        let path = item.path();
        let Ok(metadata) = item.metadata() else {
            remove_path(&path);
            continue;
        };
        if let Ok(time) = metadata.modified() {
            modified = modified.max(time);
        }
        if item.file_name() == META_FILE {
            continue;
        }
        let index = path
            .extension()
            .filter(|extension| *extension == BLOCK_EXTENSION)
            .and_then(|_| path.file_stem()?.to_str()?.parse::<u64>().ok());
        let valid = index.filter(|&index| {
            metadata.is_file()
                && block_length(stored.length, block_size, index) == Some(metadata.len())
        });
        match valid {
            Some(index) => {
                entry.blocks.insert(index);
                entry.bytes += metadata.len();
            }
            None => remove_path(&path),
        }
    }
    Some((entry, modified))
}

fn remove_path(path: &Path) {
    let result = if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    if let Err(error) = result {
        tracing::warn!(%error, "could not delete an invalid media cache file");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BLOCK: u64 = 4;

    fn meta(length: u64) -> Meta {
        Meta {
            length,
            content_type: Some("video/mp4".into()),
        }
    }

    async fn cache(dir: &Path, capacity: u64) -> DiskCache {
        DiskCache::open(dir.to_owned(), capacity, BLOCK)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn stores_and_reads_blocks() {
        let dir = tempfile::tempdir().unwrap();
        let cache = cache(dir.path(), 1024).await;
        assert!(cache.meta("a").is_none());
        assert!(
            cache.write_block("a", 0, b"abcd").await.is_err(),
            "needs meta first"
        );

        cache.set_meta("a", meta(10)).await.unwrap();
        assert_eq!(cache.meta("a"), Some(meta(10)));
        cache.write_block("a", 0, b"abcd").await.unwrap();
        cache.write_block("a", 2, b"ij").await.unwrap();
        assert!(
            cache.write_block("a", 1, b"efg").await.is_err(),
            "short block"
        );
        assert!(
            cache.write_block("a", 3, b"x").await.is_err(),
            "past the end"
        );

        assert!(cache.has_block("a", 0));
        assert!(!cache.has_block("a", 1));
        assert_eq!(
            cache.read_block("a", 0).await.as_deref(),
            Some(&b"abcd"[..])
        );
        assert_eq!(cache.read_block("a", 2).await.as_deref(), Some(&b"ij"[..]));
        assert_eq!(cache.read_block("a", 1).await, None);
        assert_eq!(cache.size(), 6);
    }

    #[tokio::test]
    async fn drops_blocks_when_the_length_changes() {
        let dir = tempfile::tempdir().unwrap();
        let cache = cache(dir.path(), 1024).await;
        cache.set_meta("a", meta(8)).await.unwrap();
        cache.write_block("a", 0, b"abcd").await.unwrap();

        // Same length: the blocks still describe the resource.
        cache.set_meta("a", meta(8)).await.unwrap();
        assert!(cache.has_block("a", 0));

        cache.set_meta("a", meta(9)).await.unwrap();
        assert!(!cache.has_block("a", 0));
        assert_eq!(cache.size(), 0);
        assert_eq!(cache.meta("a"), Some(meta(9)));
    }

    #[tokio::test]
    async fn survives_a_restart_and_drops_invalid_files() {
        let dir = tempfile::tempdir().unwrap();
        {
            let cache = cache(dir.path(), 1024).await;
            cache.set_meta("a", meta(6)).await.unwrap();
            cache.write_block("a", 0, b"abcd").await.unwrap();
            cache.write_block("a", 1, b"ef").await.unwrap();
        }
        let entry = dir.path().join(entry_id("a"));
        fs::write(entry.join("7.blk"), b"zz").unwrap();
        fs::write(entry.join("0.blk.123.tmp"), b"zz").unwrap();
        fs::write(dir.path().join("stray"), b"zz").unwrap();
        let orphan = dir.path().join(entry_id("orphan"));
        fs::create_dir(&orphan).unwrap();
        fs::write(orphan.join("0.blk"), b"abcd").unwrap();

        let cache = cache(dir.path(), 1024).await;
        assert_eq!(cache.meta("a"), Some(meta(6)));
        assert_eq!(cache.read_block("a", 1).await.as_deref(), Some(&b"ef"[..]));
        assert_eq!(cache.size(), 6);
        assert!(!entry.join("7.blk").exists());
        assert!(!entry.join("0.blk.123.tmp").exists());
        assert!(!dir.path().join("stray").exists());
        assert!(!orphan.exists());
    }

    #[tokio::test]
    async fn discards_entries_written_with_another_block_size() {
        let dir = tempfile::tempdir().unwrap();
        {
            let cache = cache(dir.path(), 1024).await;
            cache.set_meta("a", meta(4)).await.unwrap();
            cache.write_block("a", 0, b"abcd").await.unwrap();
        }
        let cache = DiskCache::open(dir.path().to_owned(), 1024, 8)
            .await
            .unwrap();
        assert!(cache.meta("a").is_none());
        assert_eq!(cache.size(), 0);
    }

    #[tokio::test]
    async fn evicts_the_least_recently_used_resources() {
        let dir = tempfile::tempdir().unwrap();
        let cache = cache(dir.path(), 8).await;
        for key in ["a", "b"] {
            cache.set_meta(key, meta(4)).await.unwrap();
            cache.write_block(key, 0, b"abcd").await.unwrap();
        }
        // Reading "a" makes "b" the least recently used.
        assert!(cache.read_block("a", 0).await.is_some());
        cache.set_meta("c", meta(4)).await.unwrap();
        cache.write_block("c", 0, b"abcd").await.unwrap();

        assert!(cache.has_block("a", 0));
        assert!(!cache.has_block("b", 0));
        assert!(cache.has_block("c", 0));
        assert_eq!(cache.size(), 8);
        assert!(!dir.path().join(entry_id("b")).exists());
    }

    #[tokio::test]
    async fn never_evicts_the_resource_being_written() {
        let dir = tempfile::tempdir().unwrap();
        let cache = cache(dir.path(), 4).await;
        cache.set_meta("big", meta(12)).await.unwrap();
        for (index, data) in [b"abcd", b"efgh", b"ijkl"].iter().enumerate() {
            cache.write_block("big", index as u64, *data).await.unwrap();
        }
        assert!(cache.has_block("big", 2));
        cache.set_meta("next", meta(4)).await.unwrap();
        cache.write_block("next", 0, b"abcd").await.unwrap();
        assert!(cache.meta("big").is_none());
        assert_eq!(cache.size(), 4);
    }

    #[tokio::test]
    async fn shrinks_to_a_new_capacity() {
        let dir = tempfile::tempdir().unwrap();
        let cache = cache(dir.path(), 1024).await;
        for key in ["a", "b", "c"] {
            cache.set_meta(key, meta(4)).await.unwrap();
            cache.write_block(key, 0, b"abcd").await.unwrap();
        }
        cache.set_capacity(4).await;
        assert_eq!(cache.size(), 4);
        assert!(cache.has_block("c", 0));
        assert!(!cache.has_block("a", 0));
    }

    #[tokio::test]
    async fn forgets_blocks_whose_files_vanished() {
        let dir = tempfile::tempdir().unwrap();
        let cache = cache(dir.path(), 1024).await;
        cache.set_meta("a", meta(4)).await.unwrap();
        cache.write_block("a", 0, b"abcd").await.unwrap();
        fs::remove_file(dir.path().join(entry_id("a")).join("0.blk")).unwrap();
        assert_eq!(cache.read_block("a", 0).await, None);
        assert!(!cache.has_block("a", 0));
        assert_eq!(cache.size(), 0);
    }

    #[tokio::test]
    async fn clears_everything() {
        let dir = tempfile::tempdir().unwrap();
        let cache = cache(dir.path(), 1024).await;
        cache.set_meta("a", meta(4)).await.unwrap();
        cache.write_block("a", 0, b"abcd").await.unwrap();
        cache.clear().await.unwrap();
        assert_eq!(cache.size(), 0);
        assert!(cache.meta("a").is_none());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
