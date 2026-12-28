//! The index of the workspace open (A3, A6): what the notes link to and
//! contain, kept on disk and up to date with the changes, so the app does not
//! need the content of all the notes; and the full-text search of the notes
//! and of the books read.
//!
//! In a workspace it is in `.mdsilo/local/` (index.db, search/), never synced;
//! for a legacy folder in the data dir of the app.

pub mod db;
pub mod parse;
pub mod search;

use crate::paths::PathExt;
use crate::storage::log_error;
use crate::wsfs::{FsEntry, LocalFs, WorkspaceFs};
use chrono::{SecondsFormat, TimeZone, Utc};
use db::{IndexDb, Row};
use search::{Doc, SearchIndex};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// A note (file or dir) of the workspace, as the frontend has them (Note),
/// without its content, with what it links to.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct IndexedNote {
  pub id: String,
  pub title: String,
  pub file_path: String,
  pub created_at: String,
  pub updated_at: String,
  pub is_dir: bool,
  pub size: u64,
  #[serde(flatten)]
  pub parsed: parse::Parsed,
}

/// The changes of the index after an update.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
pub struct IndexDelta {
  pub updated: Vec<IndexedNote>,
  pub removed: Vec<String>,
}

pub struct WorkspaceIndex {
  root: PathBuf,
  fs: Box<dyn WorkspaceFs>,
  db: IndexDb,
  /// none if it can not be opened, e.g. the workspace open in another window
  search: Option<SearchIndex>,
  /// the notes renamed or moved found by the last sync, [from, to]
  renames: Vec<(String, String)>,
}

/// Markdown (or text) notes are parsed and searched, as files.rs check_md
fn is_text_note(path: &Path) -> bool {
  path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
    matches!(
      e.to_ascii_lowercase().as_str(),
      "md" | "markdown" | "text" | "txt"
    )
  })
}

fn to_rfc3339(millis: u64) -> String {
  Utc
    .timestamp_millis_opt(millis as i64)
    .earliest()
    .unwrap_or_else(Utc::now)
    .to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// A stable short name of a path, for the index dirs of legacy folders.
fn path_key(path: &Path) -> String {
  // FNV-1a
  let mut hash: u64 = 0xcbf29ce484222325;
  for byte in path.to_string_lossy().as_bytes() {
    hash ^= *byte as u64;
    hash = hash.wrapping_mul(0x100000001b3);
  }
  format!("{hash:016x}")
}

/// Where the index of a workspace is kept.
pub fn local_dir(root: &Path) -> Option<PathBuf> {
  if root.join(".mdsilo").join("workspace.json").is_file() {
    return Some(root.join(".mdsilo").join("local"));
  }
  crate::app_dirs::data_local_dir()
    .map(|d| d.join("mdsilo").join("index").join(path_key(root)))
}

impl WorkspaceIndex {
  pub fn open(
    root: &Path,
    local: &Path,
    fs: Box<dyn WorkspaceFs>,
  ) -> Result<Self, String> {
    let db = IndexDb::open(&local.join("index.db"))?;
    let search_dir = local.join("search");
    let (search, rebuilt) = match SearchIndex::open_with_status(&search_dir) {
      Ok((search, rebuilt)) => (Some(search), rebuilt),
      Err(e) => {
        log_error(format!(
          "Error on [index: open search {}]: {e}",
          search_dir.display()
        ));
        (None, false)
      }
    };
    let mut index = Self {
      root: root.to_path_buf(),
      fs,
      db,
      search,
      renames: Vec::new(),
    };
    if rebuilt {
      // a newly created or rebuilt search index: re-index all notes and books
      index.db.clear_books()?;
      let all: Vec<String> = index.db.all().into_iter().map(|r| r.path).collect();
      index.db.delete(&all)?;
    }
    Ok(index)
  }

  pub fn root(&self) -> &Path {
    &self.root
  }

  fn rel(&self, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(&self.root).ok()?;
    let parts: Vec<String> = rel
      .components()
      .map(|c| c.as_os_str().to_string_lossy().to_string())
      .collect();
    if parts.is_empty() || parts.iter().any(|p| p.starts_with('.')) {
      return None;
    }
    Some(parts.join("/"))
  }

  fn abs(&self, rel: &str) -> String {
    self
      .root
      .join(rel)
      .normalize_slash()
      .unwrap_or_else(|| self.root.join(rel).to_string_lossy().to_string())
  }

  fn note_of(&self, row: &Row) -> IndexedNote {
    let id = self.abs(&row.path);
    let name = Path::new(&row.path);
    IndexedNote {
      title: name
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_string(),
      file_path: id.clone(),
      id,
      created_at: to_rfc3339(row.created as u64),
      updated_at: to_rfc3339(row.modified as u64),
      is_dir: row.is_dir != 0,
      size: row.size as u64,
      parsed: row.parsed(),
    }
  }

  /// The row of an entry, its note parsed (and searchable) if it is one.
  /// Returns `None` on transient I/O errors reading a text note so empty content
  /// is never permanently cached alongside the file's real `(size, modified)`.
  fn row_of(&mut self, entry: &FsEntry, rel: String) -> Option<Row> {
    let mut parsed = String::new();
    if !entry.is_dir && is_text_note(&entry.path) {
      let content = match self.fs.read_to_string(&entry.path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::InvalidData => String::new(),
        Err(_) => return None,
      };
      parsed = serde_json::to_string(&parse::parse(&content)).unwrap_or_default();
      if let Some(search) = self.search.as_mut() {
        let title = entry
          .path
          .file_stem()
          .and_then(|s| s.to_str())
          .unwrap_or_default();
        let doc = Doc {
          id: &rel,
          kind: "note",
          title,
          label: "",
          body: &content,
        };
        if let Err(e) = search.put(doc) {
          log_error(format!("Error on [index: search put {rel}]: {e}"));
        }
      }
    }
    Some(Row {
      path: rel,
      is_dir: entry.is_dir as i32,
      size: entry.size as i64,
      modified: entry.modified as i64,
      created: entry.created as i64,
      parsed,
    })
  }

  fn commit(&mut self) {
    if let Some(search) = self.search.as_mut()
      && let Err(e) = search.commit()
    {
      log_error(format!("Error on [index: search commit]: {e}"));
    }
  }

  /// Bring the index up to date with the files: only the notes new or
  /// changed (size, time) are read. Returns all the notes.
  pub fn sync(&mut self) -> Result<Vec<IndexedNote>, String> {
    let mut rows: HashMap<String, Row> = self
      .db
      .all()
      .into_iter()
      .map(|r| (r.path.clone(), r))
      .collect();
    let mut seen = HashSet::new();
    let mut changed = Vec::new();
    for entry in self.fs.walk(&self.root) {
      let Some(rel) = self.rel(&entry.path) else {
        continue;
      };
      seen.insert(rel.clone());
      let same = rows.get(&rel).is_some_and(|r| {
        (r.is_dir != 0) == entry.is_dir
          && r.size == entry.size as i64
          && r.modified == entry.modified as i64
      });
      if !same && let Some(row) = self.row_of(&entry, rel) {
        changed.push(row);
      }
    }
    let gone: Vec<String> = rows
      .keys()
      .filter(|p| !seen.contains(*p))
      .cloned()
      .collect();
    self.renames = renames_of(&rows, &gone, &changed)
      .into_iter()
      .map(|(from, to)| (self.abs(&from), self.abs(&to)))
      .collect();
    if let Some(search) = self.search.as_mut() {
      for path in &gone {
        search.delete(path);
      }
    }
    self.db.delete(&gone)?;
    self.db.put(&changed)?;
    self.commit();
    for path in &gone {
      rows.remove(path);
    }
    for row in changed {
      rows.insert(row.path.clone(), row);
    }
    Ok(rows.values().map(|r| self.note_of(r)).collect())
  }

  /// The notes renamed or moved found by the last sync, once.
  pub fn take_renames(&mut self) -> Vec<(String, String)> {
    std::mem::take(&mut self.renames)
  }

  /// Update the index for the paths changed: added, changed or removed; a dir
  /// added with its new/changed children.
  pub fn update(&mut self, paths: &[PathBuf]) -> Result<IndexDelta, String> {
    let mut delta = IndexDelta::default();
    let mut rows = Vec::new();
    let mut gone = Vec::new();
    let mut existing: Option<HashMap<String, Row>> = None;
    for path in paths {
      let Some(rel) = self.rel(path) else { continue };
      match self.fs.stat(path) {
        Some(entry) => {
          if entry.is_dir {
            let known = existing.get_or_insert_with(|| {
              self
                .db
                .all()
                .into_iter()
                .map(|r| (r.path.clone(), r))
                .collect()
            });
            for child in self.fs.walk(path) {
              if let Some(child_rel) = self.rel(&child.path) {
                let same = known.get(&child_rel).is_some_and(|r| {
                  (r.is_dir != 0) == child.is_dir
                    && r.size == child.size as i64
                    && r.modified == child.modified as i64
                });
                if !same && let Some(row) = self.row_of(&child, child_rel) {
                  rows.push(row);
                }
              }
            }
          }
          if let Some(row) = self.row_of(&entry, rel) {
            rows.push(row);
          }
        }
        None => {
          // the dir removed: its notes too
          let prefix = format!("{rel}/");
          if let Some(search) = self.search.as_mut() {
            search.delete(&rel);
            let _ = search.delete_prefix(&prefix);
          }
          delta.removed.push(self.abs(&rel));
          gone.push(rel);
        }
      }
    }
    self.db.delete(&gone)?;
    self.db.put(&rows)?;
    self.commit();
    delta.updated = rows.iter().map(|r| self.note_of(r)).collect();
    Ok(delta)
  }

  pub fn search(
    &self,
    query: &str,
    kind: Option<&str>,
    limit: usize,
  ) -> Result<Vec<SearchHit>, String> {
    let Some(search) = self.search.as_ref() else {
      return Err("search is not available".into());
    };
    Ok(
      search
        .search(query, kind, limit)?
        .into_iter()
        .map(|hit| SearchHit {
          path: if hit.kind == "note" {
            self.abs(&hit.id)
          } else {
            String::new()
          },
          id: hit.id,
          kind: hit.kind,
          title: hit.title,
          label: hit.label,
          snippet: hit.snippet,
          score: hit.score,
        })
        .collect(),
    )
  }

  /// Index the text of a book, by sections, replacing what it had.
  pub fn index_book(
    &mut self,
    hash: &str,
    title: &str,
    sections: &[BookSection],
  ) -> Result<(), String> {
    self.index_books(&[(hash, title, sections)])
  }

  /// Index the texts of some books, as (id, title, sections), committed once:
  /// a commit takes longer than the text of a book.
  pub fn index_books(
    &mut self,
    books: &[(&str, &str, &[BookSection])],
  ) -> Result<(), String> {
    let Some(search) = self.search.as_mut() else {
      return Err("search is not available".into());
    };
    for (hash, title, sections) in books {
      search.delete_prefix(&format!("book:{hash}#"))?;
      for section in *sections {
        let id = format!("book:{hash}#{}", section.cfi);
        search.put(Doc {
          id: &id,
          kind: "book",
          title,
          label: &section.label,
          body: &section.text,
        })?;
      }
    }
    search.commit()?;
    let hashes: Vec<&str> = books.iter().map(|(hash, ..)| *hash).collect();
    self.db.set_books_indexed(&hashes)
  }

  pub fn book_indexed(&mut self, hash: &str) -> bool {
    self.db.book_indexed(hash)
  }
}

/// A document found by the search: a note (its path), or a section of a
/// book (`book:<hash>#<cfi>`, as the links to books).
#[derive(Debug, Clone, serde::Serialize, PartialEq)]
pub struct SearchHit {
  pub id: String,
  pub path: String,
  pub kind: String,
  pub title: String,
  pub label: String,
  pub snippet: String,
  pub score: f32,
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct BookSection {
  pub cfi: String,
  pub label: String,
  pub text: String,
}

/// The index of the workspace open, one at a time.
static CURRENT: Mutex<Option<WorkspaceIndex>> = Mutex::new(None);

/// The notes renamed or moved while the index did not follow, e.g. while
/// the app was closed: a note gone and a new one of the same size, modified
/// time (a rename keeps both) and extension, each the only match of the other.
/// Their paths as rows have them, [from, to].
fn renames_of(
  old: &HashMap<String, Row>,
  gone: &[String],
  changed: &[Row],
) -> Vec<(String, String)> {
  fn key(row: &Row) -> (i64, i64, Option<&str>) {
    let ext = Path::new(&row.path).extension().and_then(|e| e.to_str());
    (row.size, row.modified, ext)
  }
  let note = |row: &Row| row.is_dir == 0 && is_text_note(Path::new(&row.path));
  let mut by_key: HashMap<_, (Vec<&Row>, Vec<&Row>)> = HashMap::new();
  for row in gone
    .iter()
    .filter_map(|path| old.get(path))
    .filter(|r| note(r))
  {
    by_key.entry(key(row)).or_default().0.push(row);
  }
  if by_key.is_empty() {
    return Vec::new();
  }
  for row in changed
    .iter()
    .filter(|r| !old.contains_key(&r.path) && note(r))
  {
    if let Some((_, new)) = by_key.get_mut(&key(row)) {
      new.push(row);
    }
  }
  let mut renames: Vec<(String, String)> = by_key
    .into_values()
    .filter_map(|(gone, new)| match (gone.as_slice(), new.as_slice()) {
      ([from], [to]) => Some((from.path.clone(), to.path.clone())),
      _ => None,
    })
    .collect();
  renames.sort();
  renames
}

fn with_index<T>(
  f: impl FnOnce(&mut WorkspaceIndex) -> Result<T, String>,
) -> Result<T, String> {
  let mut guard = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
  match guard.as_mut() {
    Some(index) => f(index),
    None => Err("no index open".into()),
  }
}

/// The paths as the index has them (its root canonical): e.g. /private/var
/// for /var on macOS. Walk up ancestors when a file or parent dir was removed.
fn canonical_one(p: &Path) -> PathBuf {
  if let Ok(real) = std::fs::canonicalize(p) {
    return real;
  }
  let mut cur = p;
  let mut tail = Vec::new();
  while let (Some(parent), Some(name)) = (cur.parent(), cur.file_name()) {
    tail.push(name.to_os_string());
    if let Ok(real_parent) = std::fs::canonicalize(parent) {
      let mut out = real_parent;
      for part in tail.into_iter().rev() {
        out.push(part);
      }
      return out;
    }
    cur = parent;
  }
  p.to_path_buf()
}

fn canonical(paths: &[PathBuf]) -> Vec<PathBuf> {
  paths.iter().map(|p| canonical_one(p)).collect()
}

/// Background debouncer for watcher events so the notify thread never blocks
/// on Tantivy commit/reload and bursts collapse into a single commit.
static CHANGE_TX: std::sync::LazyLock<std::sync::mpsc::Sender<Vec<PathBuf>>> =
  std::sync::LazyLock::new(|| {
    let (tx, rx) = std::sync::mpsc::channel::<Vec<PathBuf>>();
    std::thread::spawn(move || {
      let quiet = std::time::Duration::from_millis(150);
      while let Ok(first) = rx.recv() {
        let mut batch: Vec<PathBuf> = first;
        let mut seen: HashSet<PathBuf> = batch.iter().cloned().collect();
        while let Ok(more) = rx.recv_timeout(quiet) {
          for p in more {
            if seen.insert(p.clone()) {
              batch.push(p);
            }
          }
        }
        let paths = canonical(&batch);
        let mut guard = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(index) = guard.as_mut()
          && let Err(e) = index.update(&paths)
        {
          log_error(format!("Error on [index: update on changes]: {e}"));
        }
      }
    });
    tx
  });

/// Changes seen by the watcher (files.rs): the index follows them, the
/// changes the app made too. The paths out of the workspace are ignored.
pub fn on_changes(paths: &[PathBuf]) {
  if paths.is_empty() {
    return;
  }
  let _ = CHANGE_TX.send(paths.to_vec());
}

fn open_index(dir: &str) -> Result<Vec<IndexedNote>, String> {
  let root = std::fs::canonicalize(dir).map_err(|e| e.to_string())?;
  let mut guard = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
  if guard.as_ref().is_none_or(|index| index.root() != root) {
    // the previous one is dropped first: its search writer released
    guard.take();
    let local = local_dir(&root).ok_or("no dir for the index")?;
    *guard = Some(WorkspaceIndex::open(&root, &local, Box::new(LocalFs))?);
  }
  guard.as_mut().unwrap().sync()
}

/// Open the index of a workspace, up to date: all its notes without content.
#[tauri::command]
pub async fn index_open(
  app: tauri::AppHandle,
  dir: String,
) -> Result<Vec<IndexedNote>, String> {
  crate::files::grant_workspace_assets(&app, &dir);
  tauri::async_runtime::spawn_blocking(move || open_index(&dir))
    .await
    .map_err(|e| e.to_string())?
}

/// Update the index for the paths changed, e.g. written by the app.
#[tauri::command]
pub async fn index_update(paths: Vec<String>) -> Result<IndexDelta, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let paths = canonical(&paths.iter().map(PathBuf::from).collect::<Vec<_>>());
    with_index(|index| index.update(&paths))
  })
  .await
  .map_err(|e| e.to_string())?
}

/// The notes renamed or moved found by the last open of the index, e.g.
/// while the app was closed: [from, to]; once.
#[tauri::command]
pub async fn index_renames() -> Vec<(String, String)> {
  with_index(|index| Ok(index.take_renames())).unwrap_or_default()
}

/// Search the notes and the books: kind `note`, `book`, or any.
#[tauri::command]
pub async fn index_search(
  query: String,
  kind: Option<String>,
  limit: Option<usize>,
) -> Result<Vec<SearchHit>, String> {
  tauri::async_runtime::spawn_blocking(move || {
    with_index(|index| index.search(&query, kind.as_deref(), limit.unwrap_or(50)))
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Index the text of a book read, to find it by search.
#[tauri::command]
pub async fn index_book(
  hash: String,
  title: String,
  sections: Vec<BookSection>,
) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    with_index(|index| index.index_book(&hash, &title, &sections))
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Index the text of a book read by ebook/, in the index open.
pub(crate) fn index_book_sections(
  hash: &str,
  title: &str,
  sections: &[BookSection],
) -> Result<(), String> {
  with_index(|index| index.index_book(hash, title, sections))
}

/// Index the texts of some books, as (id, title, sections), at once.
pub(crate) fn index_books_sections(
  books: &[(&str, &str, &[BookSection])],
) -> Result<(), String> {
  with_index(|index| index.index_books(books))
}

/// If each of the books is indexed, in the same order.
pub(crate) fn books_are_indexed(hashes: &[&str]) -> Result<Vec<bool>, String> {
  with_index(|index| Ok(hashes.iter().map(|h| index.book_indexed(h)).collect()))
}

pub(crate) fn book_is_indexed(hash: &str) -> bool {
  with_index(|index| Ok(index.book_indexed(hash))).unwrap_or(false)
}

/// The text of the book is indexed already.
#[tauri::command]
pub async fn index_book_indexed(hash: String) -> bool {
  tauri::async_runtime::spawn_blocking(move || {
    with_index(|index| Ok(index.book_indexed(&hash))).unwrap_or(false)
  })
  .await
  .unwrap_or(false)
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs;

  fn setup(name: &str) -> (PathBuf, PathBuf) {
    let base = std::env::temp_dir()
      .join(format!("mdsilo-ws-index-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let root = base.join("ws");
    fs::create_dir_all(root.join("writing/sub")).unwrap();
    fs::create_dir_all(root.join(".mdsilo/local")).unwrap();
    fs::write(
      root.join("writing/a.md"),
      "[[B]] #tag# [i](issue:7)\n- [ ] task",
    )
    .unwrap();
    fs::write(root.join("writing/sub/b.md"), "text about searching").unwrap();
    fs::write(root.join("writing/pic.png"), [0u8, 1]).unwrap();
    fs::write(root.join(".mdsilo/hidden.md"), "[[x]]").unwrap();
    (
      fs::canonicalize(&base).unwrap(),
      fs::canonicalize(&root).unwrap(),
    )
  }

  #[test]
  fn indexes_and_follows_the_changes() {
    let (base, root) = setup("sync");
    let local = base.join("local");
    let mut index = WorkspaceIndex::open(&root, &local, Box::new(LocalFs)).unwrap();
    let notes = index.sync().unwrap();
    let by_rel = |notes: &[IndexedNote], rel: &str| {
      let id = root.join(rel).normalize_slash().unwrap();
      notes.iter().find(|n| n.id == id).cloned()
    };
    assert_eq!(notes.len(), 5); // writing, writing/sub, a.md, b.md, pic.png
    let a = by_rel(&notes, "writing/a.md").unwrap();
    assert_eq!(
      (
        a.title.as_str(),
        a.parsed.links.clone(),
        a.parsed.tags.clone()
      ),
      ("a", vec!["B".to_string()], vec!["tag".to_string()])
    );
    assert_eq!(a.parsed.issues, [7]);
    assert!(a.parsed.has_tasks);
    assert!(by_rel(&notes, "writing/sub").unwrap().is_dir);
    assert!(a.updated_at.ends_with('Z'));
    assert_eq!(
      index.search("searching", None, 10).unwrap()[0].path,
      by_rel(&notes, "writing/sub/b.md").unwrap().id
    );

    // changed and removed files, a new dir
    fs::write(root.join("writing/a.md"), "now links [[C]], longer").unwrap();
    fs::remove_dir_all(root.join("writing/sub")).unwrap();
    fs::create_dir_all(root.join("writing/new")).unwrap();
    fs::write(root.join("writing/new/c.md"), "c").unwrap();
    let delta = index
      .update(&[
        root.join("writing/a.md"),
        root.join("writing/sub"),
        root.join("writing/new"),
      ])
      .unwrap();
    assert_eq!(
      delta.removed,
      [root.join("writing/sub").normalize_slash().unwrap()]
    );
    assert_eq!(
      by_rel(&delta.updated, "writing/a.md").unwrap().parsed.links,
      ["C"]
    );
    assert!(by_rel(&delta.updated, "writing/new/c.md").is_some());
    assert!(index.search("searching", None, 10).unwrap().is_empty());
    drop(index);

    // reopened: the notes not changed are not read again
    let mut index = WorkspaceIndex::open(&root, &local, Box::new(LocalFs)).unwrap();
    let notes = index.sync().unwrap();
    assert_eq!(notes.len(), 5); // writing, a.md, pic.png, new, new/c.md
    assert_eq!(by_rel(&notes, "writing/a.md").unwrap().parsed.links, ["C"]);
    drop(index);
    fs::remove_dir_all(&base).unwrap();
  }

  #[test]
  fn finds_the_notes_renamed_while_closed() {
    let (base, root) = setup("renames");
    let local = base.join("local");
    let abs = |rel: &str| root.join(rel).normalize_slash().unwrap();
    // two notes alike: same size, written at the same time
    fs::write(root.join("writing/twin1.md"), "same").unwrap();
    fs::write(root.join("writing/twin2.md"), "same").unwrap();
    let same_time = fs::metadata(root.join("writing/twin1.md"))
      .unwrap()
      .modified()
      .unwrap();
    fs::File::options()
      .write(true)
      .open(root.join("writing/twin2.md"))
      .unwrap()
      .set_modified(same_time)
      .unwrap();
    let mut index = WorkspaceIndex::open(&root, &local, Box::new(LocalFs)).unwrap();
    index.sync().unwrap();
    assert!(index.take_renames().is_empty());
    drop(index);

    // closed: a note renamed, another moved, one deleted and one written
    fs::rename(root.join("writing/a.md"), root.join("writing/A2.md")).unwrap();
    fs::rename(root.join("writing/sub/b.md"), root.join("writing/b.md")).unwrap();
    fs::remove_file(root.join("writing/pic.png")).unwrap();
    fs::write(root.join("writing/new.md"), "new").unwrap();
    // the twins renamed: either could be either, no rename
    fs::rename(root.join("writing/twin1.md"), root.join("writing/t1.md")).unwrap();
    fs::rename(root.join("writing/twin2.md"), root.join("writing/t2.md")).unwrap();
    let mut index = WorkspaceIndex::open(&root, &local, Box::new(LocalFs)).unwrap();
    index.sync().unwrap();
    assert_eq!(
      index.take_renames(),
      [
        (abs("writing/a.md"), abs("writing/A2.md")),
        (abs("writing/sub/b.md"), abs("writing/b.md")),
      ]
    );
    // once
    assert!(index.take_renames().is_empty());
    drop(index);
    fs::remove_dir_all(&base).unwrap();
  }

  #[test]
  fn indexes_the_books() {
    let (base, root) = setup("books");
    let mut index =
      WorkspaceIndex::open(&root, &base.join("local"), Box::new(LocalFs)).unwrap();
    index.sync().unwrap();
    assert!(!index.book_indexed("h1"));
    let section = |cfi: &str, text: &str| BookSection {
      cfi: cfi.into(),
      label: "One".into(),
      text: text.into(),
    };
    index
      .index_book(
        "h1",
        "A Book",
        &[
          section("/6/2", "whales and the sea"),
          section("/6/4", "more whales"),
        ],
      )
      .unwrap();
    assert!(index.book_indexed("h1"));
    let hits = index.search("whales", Some("book"), 10).unwrap();
    assert_eq!(hits.len(), 2);
    assert!(hits.iter().all(|h| h.id.starts_with("book:h1#/6/")
      && h.path.is_empty()
      && h.title == "A Book"));
    // again: replaced
    index
      .index_book("h1", "A Book", &[section("/6/2", "the sea only")])
      .unwrap();
    assert!(index.search("whales", None, 10).unwrap().is_empty());
    drop(index);
    fs::remove_dir_all(&base).unwrap();
  }

  #[test]
  fn where_the_index_is() {
    let (base, root) = setup("local");
    assert_eq!(
      local_dir(&root),
      None.or(
        crate::app_dirs::data_local_dir()
          .map(|d| d.join("mdsilo/index").join(path_key(&root)))
      )
    );
    fs::write(root.join(".mdsilo/workspace.json"), "{}").unwrap();
    assert_eq!(local_dir(&root), Some(root.join(".mdsilo/local")));
    fs::remove_dir_all(&base).unwrap();
  }
}
