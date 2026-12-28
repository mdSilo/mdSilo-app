use crate::atomic::{is_self_write, is_temp};
use crate::paths::{PathBufExt, PathExt};
use crate::storage::log_error;
use crate::wsfs::{LocalFs, WorkspaceFs};
use ignore::WalkBuilder;
use notify::{
  Config, Event as RawEvent, RecommendedWatcher, RecursiveMode, Watcher,
  event::{EventKind, ModifyKind, RenameMode},
};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[derive(serde::Serialize, Clone, Debug)]
pub struct SimpleFileMeta {
  pub file_path: String,
  pub file_name: String,
  // pub file_type: fs::FileType,
  pub created: SystemTime,
  pub last_modified: SystemTime, // locale
  pub last_accessed: SystemTime,
  pub size: u64,
  pub readonly: bool,
  pub is_dir: bool,
  pub is_file: bool,
  pub is_hidden: bool,
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct FileMetaData {
  pub file_path: String,
  pub file_name: String,
  // pub file_type: fs::FileType,
  pub file_text: String,
  pub created: SystemTime,
  pub last_modified: SystemTime,
  pub last_accessed: SystemTime,
  pub size: u64,
  pub readonly: bool,
  pub is_dir: bool,
  pub is_file: bool,
  pub is_hidden: bool,
}

#[derive(serde::Serialize, Default)]
pub struct FolderData {
  pub number_of_files: usize,
  pub files: Vec<FileMetaData>,
}

#[derive(serde::Serialize, Clone)]
pub struct EventPayload {
  pub paths: Vec<String>,
  pub event: String,
}

// Check if a file is hidden
#[cfg(windows)]
#[inline]
pub fn check_hidden(file_path: &str) -> bool {
  // reference: https://docs.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-setfileattributesa
  let attributes = if let Ok(attr) = fs::metadata(file_path) {
    attr.file_attributes()
  } else {
    2
  };
  // FILE_ATTRIBUTE_HIDDEN 2 (0x2)
  (attributes & 0x2) > 0
}

#[cfg(unix)]
#[inline]
pub fn check_hidden(file_path: &str) -> bool {
  let basename = get_basename(file_path).0;
  basename.starts_with(".")
}

// Check if a file is hidden, with its metadata already at hand
#[cfg(windows)]
#[inline]
pub fn check_hidden_meta(_file_path: &str, meta: &fs::Metadata) -> bool {
  // FILE_ATTRIBUTE_HIDDEN 2 (0x2), no extra fs::metadata call
  (meta.file_attributes() & 0x2) > 0
}

#[cfg(unix)]
#[inline]
pub fn check_hidden_meta(file_path: &str, _meta: &fs::Metadata) -> bool {
  check_hidden(file_path)
}

#[inline]
pub fn check_md(file_path: &str) -> bool {
  let extension = Path::new(file_path)
    .extension()
    .and_then(|ext| ext.to_str());
  match extension {
    Some(et) => {
      let ext = et.to_lowercase();
      ext == "md" || ext == "markdown" || ext == "text" || ext == "txt"
    }
    None => false,
  }
}

// Get file_name or dir_name of the path given: (name, is_file)
#[tauri::command]
pub fn get_basename(file_path: &str) -> (String, bool) {
  let path = Path::new(file_path);
  let name = path.file_name();
  let is_file = path.is_file();
  if let Some(basename) = name {
    match basename.to_str() {
      Some(n) => return (n.to_string(), is_file),
      None => {
        log_error("Err on [get_basename: convert basename OsStr to str]");

        return (String::new(), is_file);
      }
    }
  }
  (String::new(), is_file)
}

fn trim_trailing_sep(path: &str) -> &str {
  let trimmed = path.trim_end_matches(['/', '\\']);
  if trimmed.is_empty() && !path.is_empty() {
    "/"
  } else if trimmed.len() == 2 && trimmed.ends_with(':') {
    // Preserve Windows drive root like "C:/" instead of drive-relative "C:"
    &path[..3.min(path.len())]
  } else {
    trimmed
  }
}

// get dir path of a dir or file and normalize
#[tauri::command]
pub fn get_dirpath(path: &str) -> String {
  let file_path = trim_trailing_sep(path);
  let path = Path::new(file_path);
  let is_dir = path.is_dir();
  let is_file = path.is_file();
  if is_dir {
    Path::new(file_path).normalize_slash().unwrap_or_default()
  } else if is_file {
    let dir_path = path.parent().unwrap_or(path);
    dir_path.normalize_slash().unwrap_or_default()
  } else {
    String::new()
  }
}

// get parent dir path
#[tauri::command]
pub fn get_parent_dir(path: &str) -> String {
  let file_path = trim_trailing_sep(path);
  let path = Path::new(file_path);
  let dir_path = path.parent().unwrap_or(path);
  dir_path.normalize_slash().unwrap_or_default()
}

// join path and normalize
#[tauri::command]
pub fn join_paths(root: &str, parts: Vec<&str>) -> String {
  let mut root_path = Path::new(trim_trailing_sep(root)).to_path_buf();
  if parts.is_empty() {
    return root_path.normalize_slash().unwrap_or_default();
  }

  for part in parts {
    let trim_part = part
      .trim_start_matches(['/', '\\'])
      .trim_end_matches(['/', '\\']);
    if trim_part.is_empty() {
      continue;
    }
    root_path = root_path.join(trim_part);
  }

  root_path.normalize_slash().unwrap_or_default()
}

/// The name of the file or dir of the path, without checking it
fn file_name_of(file_path: &str) -> String {
  Path::new(file_path)
    .file_name()
    .and_then(|name| name.to_str())
    .unwrap_or_default()
    .to_string()
}

/// A time of the metadata, now if the platform does not have it
fn time_or_now(time: std::io::Result<SystemTime>, what: &str) -> SystemTime {
  time.unwrap_or_else(|e| {
    log_error(format!(
      "Error on [get_simple_meta: get file {what}]: {e:?}"
    ));
    SystemTime::now()
  })
}

// get file metadate without content
pub fn get_simple_meta(file_path: &str) -> Result<SimpleFileMeta, String> {
  let metadata = match fs::metadata(file_path) {
    Ok(data) => data,
    Err(e) => {
      log_error(format!("Err on [get_simple_meta: read meatadata]: {:?}", e));
      return Err(format!("Err on read meatadata: {:?}", e));
    }
  };

  let normalized_path = match Path::new(file_path).normalize_slash() {
    Some(normalized) => normalized,
    None => {
      log_error(format!(
        "Err on [get_simple_meta: normalized_path]: {}",
        file_path
      ));
      return Err(format!("Err on normalize Path: {}", file_path));
    }
  };

  // name.ext
  let file_name = file_name_of(file_path);
  let is_dir = metadata.is_dir();
  let is_file = metadata.is_file();
  let is_hidden = check_hidden_meta(file_path, &metadata);
  let size = metadata.len();
  let readonly = metadata.permissions().readonly();
  let last_modified = time_or_now(metadata.modified(), "modified");
  let last_accessed = time_or_now(metadata.accessed(), "last accessed");
  let created = time_or_now(metadata.created(), "created");

  Ok(SimpleFileMeta {
    file_path: normalized_path,
    file_name,
    // file_type,
    created,
    last_modified,
    last_accessed,
    size,
    readonly,
    is_dir,
    is_file,
    is_hidden,
  })
}

// Get meatdata of a file
#[tauri::command]
pub async fn get_file_meta(file_path: &str) -> Result<FileMetaData, String> {
  let meta_data = match get_simple_meta(file_path) {
    Ok(data) => data,
    Err(e) => {
      log_error(format!(
        "Error on [get_file_meta: get_simple_meta, {}]: {:?}",
        file_path, e
      ));
      return Err(e);
    }
  };

  // get text if md file
  let file_text = if meta_data.is_file && check_md(file_path) {
    match fs::read_to_string(file_path) {
      Ok(text) => text,
      Err(e) => {
        log_error(format!(
          "Error on [get_file_meta: read_to_string, {}]: {}",
          file_path, e
        ));
        String::new()
      }
    }
  } else {
    String::new()
  };

  Ok(FileMetaData {
    file_path: meta_data.file_path,
    file_name: meta_data.file_name,
    // file_type: meta_data.file_type,
    file_text,
    created: meta_data.created,
    last_modified: meta_data.last_modified,
    last_accessed: meta_data.last_accessed,
    size: meta_data.size,
    readonly: meta_data.readonly,
    is_dir: meta_data.is_dir,
    is_file: meta_data.is_file,
    is_hidden: meta_data.is_hidden,
  })
}

// Check if a given path is a directory
//
// Return false if not exist or it isn't a directory
#[tauri::command]
pub fn is_dir(path: &Path) -> Result<bool, String> {
  match fs::metadata(path) {
    Ok(meta) => Ok(meta.is_dir()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
    Err(e) => {
      log_error(format!("Error on [is_dir: fs::metadata]: {:?}", e));
      Ok(false)
    }
  }
}

// Check if a given path is a file
//
// Return false if not exist or it isn't
#[tauri::command]
pub fn is_file(path: &Path) -> Result<bool, String> {
  match fs::metadata(path) {
    Ok(meta) => Ok(meta.is_file()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
    Err(e) => {
      log_error(format!("Error on [is_file: fs::metadata]: {:?}", e));
      Ok(false)
    }
  }
}

// Read files and its information of a directory
#[tauri::command]
pub async fn read_directory(dir: &str) -> Result<FolderData, String> {
  let paths = match fs::read_dir(dir) {
    Ok(res) => res,
    Err(e) => {
      log_error(format!("Error on [read_directory: dir {}]: {:?}", dir, e));
      return Ok(FolderData::default());
    }
  };

  let mut files = Vec::new();

  for path in paths {
    let file_path = match path {
      Ok(p) => p.path().display().to_string(),
      Err(e) => {
        log_error(format!("Error on [read_directory: check path]: {:?}", e));
        continue;
      }
    };

    if let Ok(file) = get_file_meta(&file_path).await {
      files.push(file);
    }
  }

  Ok(FolderData {
    number_of_files: files.len(),
    files,
  })
}

// Get array of files of a directory
#[tauri::command]
pub async fn list_directory(dir: &str) -> Result<Vec<FileMetaData>, String> {
  Ok(list_dir_entries(dir))
}

// List the direct children of a directory, w/o content.
// Walk the single level: hidden skipped, .gitignore not applied.
pub fn list_dir_entries(dir: &str) -> Vec<FileMetaData> {
  let root = match fs::canonicalize(dir) {
    Ok(root) => root,
    Err(_) => return vec![],
  };

  WalkBuilder::new(root)
    .max_depth(Some(1))
    .follow_links(false)
    .git_ignore(false)
    .hidden(true)
    .build()
    .filter_map(|entry| entry.ok())
    .filter(|entry| entry.depth() == 1)
    .filter_map(|entry| meta_of_entry(&entry))
    .collect()
}

/// The metadata of an entry walked, without content.
fn meta_of_entry(entry: &ignore::DirEntry) -> Option<FileMetaData> {
  let metadata = entry.metadata().ok()?;
  let file_path = entry.path().normalize_slash()?;
  let is_hidden = check_hidden_meta(&file_path, &metadata);
  Some(FileMetaData {
    file_name: file_name_of(&file_path),
    file_text: String::new(),
    created: metadata.created().unwrap_or_else(|_| SystemTime::now()),
    last_modified: metadata.modified().unwrap_or_else(|_| SystemTime::now()),
    last_accessed: metadata.accessed().unwrap_or_else(|_| SystemTime::now()),
    size: metadata.len(),
    readonly: metadata.permissions().readonly(),
    is_dir: metadata.is_dir(),
    is_file: metadata.is_file(),
    is_hidden,
    file_path,
  })
}

// Check if path given exists
#[tauri::command]
pub fn file_exist(file_path: &str) -> bool {
  fs::metadata(file_path).is_ok()
}

// Create directory recursively
#[tauri::command]
pub async fn create_dir_recursive(dir_path: String) -> bool {
  fs::create_dir_all(dir_path).is_ok()
}

// File operations:
// create
// rename
// write
// copy
// delete

// Create a file if it does not exist: an existing one is kept as is
#[tauri::command]
pub async fn create_file(file_path: String) -> bool {
  if let Some(p) = Path::new(&file_path).parent() {
    create_dir_recursive(p.display().to_string()).await;
  }

  fs::OpenOptions::new()
    .write(true)
    .create(true)
    .truncate(false)
    .open(file_path)
    .is_ok()
}

// read file to string
#[tauri::command]
pub async fn read_file(file_path: String) -> String {
  LocalFs
    .read_to_string(Path::new(&file_path))
    .map_err(|e| {
      log_error(format!(
        // Display, not Debug: the Debug of a UTF-8 error has all the bytes of the file
        "Error on [read_file: read_to_string, {}]: {}",
        file_path, e
      ))
    })
    .unwrap_or_else(|_| String::from("")) // nothing
}

// write to a file
#[tauri::command]
pub async fn write_file(file_path: String, text: String) -> bool {
  write_out_blocking(file_path, text.into_bytes()).await
}

/// `write_out`, which may take long (a file in a cloud), not on a thread of the
/// async runtime.
async fn write_out_blocking(file_path: String, data: Vec<u8>) -> bool {
  tauri::async_runtime::spawn_blocking(move || write_out(&file_path, &data))
    .await
    .unwrap_or(false)
}

/// Write the file of the path; on Android it may be the URI of a file created
/// in the save dialog.
pub fn write_out(file_path: &str, data: &[u8]) -> bool {
  #[cfg(target_os = "android")]
  if crate::android::is_content_uri(file_path) {
    return crate::android::write_uri(file_path, data)
      .map_err(|e| log_error(format!("Error on [write_out]: {e}")))
      .is_ok();
  }
  LocalFs.write_atomic(Path::new(file_path), data).is_ok()
}

#[tauri::command]
pub async fn download_file(file_path: String, blob: Vec<u8>) -> bool {
  write_out_blocking(file_path, blob).await
}

// rename the file
#[tauri::command]
pub async fn rename_file(from_path: String, to_path: String) -> bool {
  LocalFs
    .rename(Path::new(&from_path), Path::new(&to_path))
    .is_ok()
}

// copy the file
#[tauri::command]
pub async fn copy_file(src_path: String, to_path: String) -> bool {
  if let Some(p) = Path::new(&to_path).parent() {
    create_dir_recursive(p.display().to_string()).await;
  }

  fs::copy(src_path, to_path).is_ok()
}

/// The same content, compared without reading the files whole
fn same_content(a: &Path, b: &Path) -> bool {
  use std::io::Read;
  let (Ok(meta_a), Ok(meta_b)) = (fs::metadata(a), fs::metadata(b)) else {
    return false;
  };
  if meta_a.len() != meta_b.len() {
    return false;
  }
  let (Ok(mut file_a), Ok(mut file_b)) = (fs::File::open(a), fs::File::open(b))
  else {
    return false;
  };
  let (mut buf_a, mut buf_b) = ([0u8; 8192], [0u8; 8192]);
  loop {
    let Ok(n) = file_a.read(&mut buf_a) else {
      return false;
    };
    if n == 0 {
      return true;
    }
    if file_b.read_exact(&mut buf_b[..n]).is_err() || buf_a[..n] != buf_b[..n] {
      return false;
    }
  }
}

/// Where to put `src` in `dir`, by its name: (path, already there). Never
/// replace another file: `name-1.ext`, `name-2.ext`... are tried.
fn asset_target(
  src: &Path,
  dir: &Path,
  file_name: &str,
) -> (std::path::PathBuf, bool) {
  let name = Path::new(file_name);
  let stem = name
    .file_stem()
    .and_then(|s| s.to_str())
    .unwrap_or(file_name);
  let ext = name.extension().and_then(|e| e.to_str());
  let src_real = fs::canonicalize(src).ok();
  let mut i = 0;
  loop {
    let candidate = match (i, ext) {
      (0, _) => dir.join(file_name),
      (_, Some(ext)) => dir.join(format!("{stem}-{i}.{ext}")),
      (_, None) => dir.join(format!("{stem}-{i}")),
    };
    if !candidate.exists() {
      return (candidate, false);
    }
    // the file itself, or a copy of it
    if src_real.is_some() && fs::canonicalize(&candidate).ok() == src_real
      || same_content(src, &candidate)
    {
      return (candidate, true);
    }
    i += 1;
  }
}

// copy the assets(image...) to the `assets` dir of the given work dir
// return (absolute_path, relative_path_to_work_dir), empty on failure
#[tauri::command]
pub async fn copy_file_to_assets(
  src_path: String,
  work_dir: String,
) -> (String, String) {
  let src = Path::new(&src_path);
  if !src.is_file() {
    return (String::new(), String::new());
  }
  let file_name = file_name_of(&src_path);
  let assets = Path::new(&work_dir).join("assets");
  if fs::create_dir_all(&assets).is_err() {
    return (String::new(), String::new());
  }

  let (target, in_place) = asset_target(src, &assets, &file_name);
  let target_name = file_name_of(&target.display().to_string());
  let to_path = target.normalize_slash().unwrap_or_default();
  let relative_to_path = Path::new("./assets")
    .join(&target_name)
    .normalize_slash()
    .unwrap_or_default();

  // copying a file onto itself would empty it
  if in_place || fs::copy(src, &target).is_ok() {
    (to_path, relative_to_path)
  } else {
    (String::new(), String::new())
  }
}

// Delete files or dirs
// note: will not delete dir if any file in dir on Linux
#[tauri::command]
pub async fn delete_files(paths: Vec<String>) -> bool {
  // no trash on mobile: gone for good
  #[cfg(mobile)]
  let delete = move || remove_all(&paths);
  #[cfg(desktop)]
  let delete = move || trash::delete_all(paths).is_ok();
  tauri::async_runtime::spawn_blocking(delete)
    .await
    .unwrap_or(false)
}

/// Remove each, also after one which can't be.
/// @returns all are removed
#[cfg(any(mobile, test))]
fn remove_all(paths: &[String]) -> bool {
  paths.iter().fold(true, |all, path| {
    let removed = LocalFs.remove(Path::new(path));
    if let Err(e) = &removed {
      log_error(format!("Error on [delete_files: {path}]: {e}"));
    }
    all && removed.is_ok()
  })
}

#[tauri::command]
pub fn detect_lang(text: String) -> String {
  match whatlang::detect(&text) {
    Some(info) => info.lang().to_string(),
    None => "".to_string(),
  }
}

// Only one directory is watched at a time. Watching again, e.g. after the
// page is reloaded or another folder is opened, replaces the previous watcher,
// which is dropped and so stops.
static DIR_WATCHER: Mutex<Option<RecommendedWatcher>> = Mutex::new(None);

fn log_watch_err(info: String) {
  log_error(info);
}

/// A folder broad enough to hold everything: the root of a drive, the home.
fn is_too_broad(dir: &Path) -> bool {
  use std::path::Component;
  // where it leads to: not `/a/..`, nor a link to a broad one
  let real = dir.canonicalize().unwrap_or_else(|_| lexical(dir));
  let dir = real.as_path();
  let named = dir
    .components()
    .filter(|c| matches!(c, Component::Normal(_)))
    .count();
  if !dir.is_absolute() || named == 0 {
    return true;
  }
  #[cfg(target_os = "android")]
  if is_shared_root(dir) {
    return true;
  }
  crate::app_dirs::home_dir().is_some_and(|home| {
    // the home, or above it
    home.canonicalize().unwrap_or(home).starts_with(dir)
  })
}

/// The path without `.` and `..`, by its text only: of a dir not there.
fn lexical(path: &Path) -> PathBuf {
  use std::path::Component;
  let mut out = PathBuf::new();
  for part in path.components() {
    match part {
      Component::CurDir => {}
      Component::ParentDir => {
        out.pop();
      }
      part => out.push(part),
    }
  }
  out
}

/// Android: a folder with all the files of a storage of the device, by any of
/// its paths, or above it.
#[cfg(any(target_os = "android", test))]
fn is_shared_root(dir: &Path) -> bool {
  let parts: Vec<_> = dir.iter().skip(1).filter_map(|p| p.to_str()).collect();
  matches!(
    parts[..],
    // /storage, /sdcard
    []
      | [_]
      // /storage/<SD card>, /mnt/sdcard, /data/media
      | ["storage" | "mnt" | "data", _]
      // /storage/emulated/0, /storage/self/primary
      | ["storage", "emulated" | "self", _]
      | ["data", "media" | "user", _]
      // /mnt/media_rw/<SD card>, /mnt/user/0/primary, /mnt/user/0/emulated/0
      | ["mnt", _, _]
      | ["mnt", _, _, "primary" | "emulated"]
      | ["mnt", _, _, "emulated", _]
  )
}

/// Copy a folder out to `to`, or beside it (`to-1`...) if that exists; the
/// folder is then left renamed, as a copy not to be taken again. A folder
/// without files is nothing to copy.
/// @returns the folder to use: `to`, or the one copied to
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn move_out(from: &Path, to: &Path) -> std::io::Result<PathBuf> {
  // one at a time: another one would remove the copy being made
  static MOVING: Mutex<()> = Mutex::new(());
  let _moving = MOVING.lock().unwrap_or_else(|e| e.into_inner());

  fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
      let entry = entry?;
      let target = to.join(entry.file_name());
      let kind = entry.file_type()?;
      if kind.is_dir() {
        copy(&entry.path(), &target)?;
      } else if kind.is_file() || entry.path().is_file() {
        fs::copy(entry.path(), target)?;
      }
      // else a link to a folder, or to nothing: left in the folder renamed
    }
    Ok(())
  }
  // hidden ones are not walked: the app makes those itself
  if !LocalFs.walk(from).iter().any(|e| !e.is_dir) {
    return Ok(to.to_path_buf());
  }
  let numbered = |path: &Path, n: usize| match n {
    0 => path.to_path_buf(),
    n => {
      let name = path.file_name().unwrap_or_default().to_string_lossy();
      path.with_file_name(format!("{name}-{n}"))
    }
  };
  let free = |path: &Path| (0..).map(|n| numbered(path, n)).find(|p| !p.exists());
  let target = free(to).unwrap_or_else(|| to.to_path_buf());
  // whole or not at all: stopped halfway, it is copied again
  let part = target.with_extension("part");
  let _ = fs::remove_dir_all(&part);
  if let Err(e) = copy(from, &part).and_then(|_| fs::rename(&part, &target)) {
    let _ = fs::remove_dir_all(&part);
    return Err(e);
  }
  let done = free(&from.with_extension("moved"));
  let done = done.unwrap_or_else(|| from.with_extension("moved"));
  if let Err(e) = fs::rename(from, done) {
    // it would be copied again each time, to another folder
    let _ = fs::remove_dir_all(&target);
    return Err(e);
  }
  Ok(target)
}

/// Let the webview load the files of the workspace by `asset:` URLs; never a
/// whole drive or the home folder (media files load anywhere, see tauri.conf.json).
pub fn grant_workspace_assets(app: &AppHandle, dir: &str) {
  let path = Path::new(dir);
  if is_too_broad(path) {
    log_error(format!(
      "Not granting asset access to a broad folder: {dir}"
    ));
    return;
  }
  let _ = app.asset_protocol_scope().allow_directory(path, true);
}

// Listen to change events in a directory, emit them to the window.
// It returns once watching: the events are handled on the watcher's thread,
// never block a thread of the async runtime, otherwise the commands
// invoked later would hang once all the threads are blocked.
#[tauri::command]
pub async fn listen_dir(
  dir: String,
  window: tauri::Window,
) -> Result<String, String> {
  // stop the previous watcher first
  unlisten_dir();
  grant_workspace_assets(window.app_handle(), &dir);

  // FSEvents (macOS) reports the resolved paths, e.g. /private/var/.. for
  // /var/.., map them back to the dir as opened, which the notes are keyed by.
  // Other watchers report the paths under the dir as watched already.
  let real_dir = cfg!(target_os = "macos")
    .then(|| fs::canonicalize(&dir).ok())
    .flatten()
    .filter(|real| real.as_path() != Path::new(&dir));
  let dir_path = Path::new(&dir).to_path_buf();
  let watched =
    PathBuf::from(dir_path.normalize_slash().unwrap_or_else(|| dir.clone()));
  let to_dir_path = move |path: &Path| -> String {
    let path = match &real_dir {
      Some(real) => match path.strip_prefix(real) {
        Ok(rest) => dir_path.join(rest),
        Err(_) => path.to_path_buf(),
      },
      None => path.to_path_buf(),
    };
    path.normalize_slash().unwrap_or_default()
  };

  let emit = move |event: &str, paths: Vec<String>| {
    // emit event here, then Frontend will listen the event.
    // frontend: src/workspace/directory.ts/DirectoryAPI/listen
    if paths.is_empty() {
      return;
    }
    window
      .emit(
        "changes",
        EventPayload {
          paths,
          event: event.to_string(),
        },
      )
      .unwrap_or(());
  };

  let mut renames = RenamePairs::default();
  let handler = move |res: notify::Result<RawEvent>| match res {
    Ok(RawEvent {
      paths,  // Vec<PathBuff>
      kind,   // EventKind: Access,Create,Modify,Remove
      ..      // attrs,  // EventAttributes: tracker, flag...
    }) => {
      // not the temp files of atomic writes, nor the hidden files and dirs:
      // .git/, .mdsilo/... are never listed
      let paths: Vec<String> = paths
        .iter()
        .map(|path| to_dir_path(path))
        .filter(|path| !is_hidden_in(&watched, Path::new(path)) && !is_temp(Path::new(path)))
        .collect();
      // the index follows all the changes, the app's too (see index/)
      if matches!(kind, EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)) {
        let changed: Vec<std::path::PathBuf> = paths.iter().map(std::path::PathBuf::from).collect();
        crate::index::on_changes(&changed);
      }
      // nor the files as the app wrote them: the app has their content already
      let paths: Vec<String> = paths.into_iter().filter(|path| !is_self_write(Path::new(path))).collect();
      if paths.is_empty() {
        return;
      }
      // a rename, its old and new paths: "renamed" [from, to], after the
      // two sides reported as renameFrom and renameTo; the frontend follows
      // it as a rename in the app (links, issues, the notes of a book)
      let emit_renamed = |pair: Option<(String, String)>| {
        if let Some((from, to)) = pair {
          emit("renamed", vec![from, to]);
        }
      };
      let now = Instant::now();
      match kind {
        // EventKind::Access(_) => "access",
        EventKind::Create(_) => {
          renames.other();
          emit("create", paths)
        }
        EventKind::Modify(ModifyKind::Name(rename)) => match rename {
          RenameMode::To => {
            let pair = renames.to(&paths, now);
            emit("renameTo", paths);
            emit_renamed(pair);
          }
          RenameMode::From => {
            renames.from(&paths, now);
            emit("renameFrom", paths);
          }
          // [from, to] of a rename reported by From and To already, on
          // Linux: both paths still there if neither is a temp file
          RenameMode::Both => {
            if let [from, to] = paths.as_slice() {
              emit_renamed(Some((from.clone(), to.clone())));
            }
          }
          // FSEvents (macOS) cannot tell the old path from the new one of a
          // rename: the path is the new one if it exists, the old one if not
          _ => {
            let (to, from): (Vec<String>, Vec<String>) =
              paths.into_iter().partition(|path| Path::new(path).exists());
            renames.from(&from, now);
            let pair = renames.to(&to, now);
            emit("renameFrom", from);
            emit("renameTo", to);
            emit_renamed(pair);
          }
        },
        EventKind::Modify(_) => {
          renames.other();
          emit("write", paths)
        }
        EventKind::Remove(_) => {
          renames.other();
          emit("remove", paths)
        }
        _ => {}
      }
    }
    Err(e) => log_watch_err(format!("error on [listen_dir: receive event]: {}", e)),
  };

  let mut watcher =
    RecommendedWatcher::new(handler, Config::default()).map_err(|e| {
      log_watch_err(format!("Err on [listen_dir: new watcher] : {}", e));
      format!("new watcher err: {}", e)
    })?;
  watcher
    .watch(dir.as_ref(), RecursiveMode::Recursive)
    .map_err(|e| {
      log_watch_err(format!("Err on [listen_dir: watch]: {}", e));
      format!("watch err: {}", e)
    })?;

  match DIR_WATCHER.lock() {
    Ok(mut current) => {
      current.replace(watcher);
      Ok(dir)
    }
    Err(e) => {
      log_watch_err(format!("Err on [listen_dir: lock watcher]: {}", e));
      Err(format!("lock watcher on listen err: {}", e))
    }
  }
}

/// The old and new paths of a rename reported apart, paired: the new one
/// right after the old one (Windows: From then To; FSEvents on macOS: two
/// events the frontend can tell apart by the path still there or not). On
/// Linux the rename is reported whole (Both), the sides are not paired.
struct RenamePairs {
  /// the sides are reported apart
  apart: bool,
  from: Option<(String, Instant)>,
}

impl Default for RenamePairs {
  fn default() -> Self {
    Self {
      apart: !cfg!(target_os = "linux"),
      from: None,
    }
  }
}

/// The new path of a rename comes right after the old one: a file moved out
/// of the dir, then later another one moved in, is no rename.
const RENAME_PAIR_WINDOW: Duration = Duration::from_millis(500);

impl RenamePairs {
  /// The old path of a rename, one only.
  fn from(&mut self, paths: &[String], now: Instant) {
    if !self.apart || paths.is_empty() {
      return;
    }
    self.from = match paths {
      [path] => Some((path.clone(), now)),
      _ => None,
    };
  }

  /// The new path of a rename: [from, to] if it follows the old one.
  fn to(&mut self, paths: &[String], now: Instant) -> Option<(String, String)> {
    if paths.is_empty() {
      return None;
    }
    let (from, at) = self.from.take()?;
    match paths {
      [to] if *to != from && now.duration_since(at) <= RENAME_PAIR_WINDOW => {
        Some((from, to.clone()))
      }
      _ => None,
    }
  }

  /// Another change in between: no rename.
  fn other(&mut self) {
    self.from = None;
  }
}

/// A path in the dir with a hidden file or dir on the way: `.git/HEAD`;
/// the dir itself may be in a hidden one
fn is_hidden_in(dir: &Path, path: &Path) -> bool {
  path.strip_prefix(dir).is_ok_and(|rel| {
    rel.components().any(|c| {
      c.as_os_str()
        .to_str()
        .is_some_and(|name| name.starts_with('.'))
    })
  })
}

// Stop watching the directory, if any
pub fn unlisten_dir() {
  if let Ok(mut current) = DIR_WATCHER.lock() {
    current.take();
  }
}

const BLOCKED_OPEN_EXTS: &[&str] = &[
  "exe", "bat", "cmd", "com", "msi", "msp", "scr", "pif", "ps1", "vbs", "vbe", "js",
  "jse", "wsf", "wsh", "hta", "lnk", "reg", "inf", "cpl", "msc", "sh", "bash",
  "zsh", "csh", "ksh", "command", "app", "pkg", "dmg", "desktop", "appimage", "run",
];

fn is_safe_web_link(url: &str) -> bool {
  let trimmed = url.trim();
  let lower = trimmed.to_ascii_lowercase();
  lower.starts_with("https://")
    || lower.starts_with("http://")
    || lower.starts_with("mailto:")
}

/// URI schemes never handed to the system: scripts, network shares (they
/// leak credentials or run remote files), and Windows handlers of attacks.
const BLOCKED_SCHEMES: &[&str] = &[
  "javascript",
  "vbscript",
  "data",
  "blob",
  "jar",
  "smb",
  "cifs",
  "nfs",
  "afp",
  "webdav",
  "dav",
  "ftp",
  "sftp",
  "ldap",
  "ldaps",
  "telnet",
  "shell",
  "hcp",
  "its",
  "mk",
  "mhtml",
  "search",
  "search-ms",
  "res",
  "about",
  "chrome",
  "tauri",
  "asset",
  "ipc",
  "mdsplugin",
  "x-apple-systempreferences",
];

/// A link to another app, e.g. `zotero://select/..`, `tel:`, not a dangerous one.
fn is_safe_app_scheme(scheme: &str) -> bool {
  let scheme = scheme.to_ascii_lowercase();
  !scheme.is_empty()
    && scheme.len() > 1
    && scheme
      .chars()
      .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    && !scheme.starts_with("ms-")
    && !BLOCKED_SCHEMES.contains(&scheme.as_str())
}

/// A web link, or a link to another app (no local file).
fn is_safe_link(url: &str) -> bool {
  let trimmed = url.trim();
  if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
    return false;
  }
  if is_safe_web_link(trimmed) {
    return true;
  }
  trimmed
    .split_once(':')
    .is_some_and(|(scheme, _)| scheme != "file" && is_safe_app_scheme(scheme))
}

fn is_safe_open_target(target: &str) -> bool {
  let trimmed = target.trim();
  if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
    return false;
  }
  if is_safe_web_link(trimmed) {
    return true;
  }
  // Reject arbitrary URI schemes (e.g. smb:, ms-msdt:, javascript:, data:)
  // while permitting local filesystem paths (including Windows drive letters
  // like C:\... or C:/...).
  if let Some(colon) = trimmed.find(':') {
    let prefix = &trimmed[..colon];
    let is_windows_drive = prefix.len() == 1
      && prefix.as_bytes()[0].is_ascii_alphabetic()
      && matches!(trimmed.as_bytes().get(colon + 1), Some(b'\\' | b'/'));
    let is_file_uri =
      prefix.eq_ignore_ascii_case("file") && trimmed[colon + 1..].starts_with("//");
    if !is_windows_drive && !is_file_uri {
      return is_safe_app_scheme(prefix);
    }
  }
  let path_str = trimmed
    .strip_prefix("file://")
    .or_else(|| trimmed.strip_prefix("FILE://"))
    .unwrap_or(trimmed);
  if let Some(ext) = Path::new(path_str)
    .extension()
    .and_then(|e| e.to_str())
    .map(|e| e.to_ascii_lowercase())
    && BLOCKED_OPEN_EXTS.contains(&ext.as_str())
  {
    return false;
  }
  true
}

// opn url with default application(like: web browser)
#[tauri::command]
pub fn open_url(url: String) -> bool {
  if !is_safe_open_target(&url) {
    log_error(format!("Blocked unsafe open_url target: {url}"));
    return false;
  }
  open_in_system(&url)
}

#[tauri::command]
pub fn open_link(_app: AppHandle, url: String) {
  if !is_safe_link(&url) {
    log_error(format!("Blocked unsafe open_link URL: {url}"));
    return;
  }
  open_in_system(&url);
}

fn open_in_system(target: &str) -> bool {
  #[cfg(target_os = "android")]
  let opened = crate::android::open(target)
    .map_err(|e| log_error(format!("Error on opening: {e}")))
    .is_ok();
  #[cfg(not(target_os = "android"))]
  let opened = open::that(target).is_ok();
  opened
}

/// watch event as a bridge from injected script to frontend via invoke()
// workflow:
// - can invoke() in inject scripts
// - listen emited event and handle on frontend:
//   src/workspace/directory.ts/DirectoryAPI/listen
#[tauri::command]
pub async fn watch_event(id: String, ev: String, window: tauri::Window) {
  // println!("watch: {ev}, {id}");
  window
    .emit(
      "changes",
      EventPayload {
        paths: vec![id],
        event: ev,
      },
    )
    .unwrap_or(());
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::path::PathBuf;

  #[test]
  fn pairs_the_sides_of_a_rename_reported_apart() {
    let now = Instant::now();
    let p = |s: &str| vec![s.to_string()];
    // Linux: reported whole, by Both
    let mut whole = RenamePairs {
      apart: false,
      from: None,
    };
    whole.from(&p("/ws/a.md"), now);
    assert_eq!(whole.to(&p("/ws/b.md"), now), None);

    let mut pairs = RenamePairs {
      apart: true,
      from: None,
    };
    pairs.from(&p("/ws/a.md"), now);
    assert_eq!(
      pairs.to(&p("/ws/b.md"), now + Duration::from_millis(10)),
      Some(("/ws/a.md".into(), "/ws/b.md".into()))
    );
    // once only
    assert_eq!(pairs.to(&p("/ws/c.md"), now), None);
    // another change in between, or too late: no rename
    pairs.from(&p("/ws/a.md"), now);
    pairs.other();
    assert_eq!(pairs.to(&p("/ws/b.md"), now), None);
    pairs.from(&p("/ws/a.md"), now);
    assert_eq!(pairs.to(&p("/ws/b.md"), now + Duration::from_secs(2)), None);
    // nothing new yet (FSEvents: the old side alone): still waiting
    pairs.from(&p("/ws/a.md"), now);
    assert_eq!(pairs.to(&[], now), None);
    assert!(pairs.to(&p("/ws/b.md"), now).is_some());
  }

  fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
      "mdsilo-files-{}-{}",
      name,
      std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  fn s(path: &Path) -> String {
    path.normalize_slash().unwrap()
  }

  #[tokio::test]
  async fn an_asset_never_replaces_another_file() {
    let dir = temp_dir("assets");
    let work = dir.join("work");
    fs::write(dir.join("pic.png"), b"first").unwrap();
    let (abs, rel) = copy_file_to_assets(s(&dir.join("pic.png")), s(&work)).await;
    assert_eq!(
      (abs.as_str(), rel.as_str()),
      (s(&work.join("assets/pic.png")).as_str(), "./assets/pic.png")
    );

    // another picture of the same name
    fs::create_dir_all(dir.join("other")).unwrap();
    fs::write(dir.join("other/pic.png"), b"second").unwrap();
    let (abs, rel) =
      copy_file_to_assets(s(&dir.join("other/pic.png")), s(&work)).await;
    assert_eq!(rel, "./assets/pic-1.png");
    assert_eq!(fs::read(&abs).unwrap(), b"second");
    assert_eq!(fs::read(work.join("assets/pic.png")).unwrap(), b"first");

    // the same picture again: no new copy
    let (_, rel) =
      copy_file_to_assets(s(&dir.join("other/pic.png")), s(&work)).await;
    assert_eq!(rel, "./assets/pic-1.png");
    assert_eq!(fs::read_dir(work.join("assets")).unwrap().count(), 2);
    fs::remove_dir_all(&dir).unwrap();
  }

  #[tokio::test]
  async fn an_asset_already_in_place_is_kept_as_is() {
    let dir = temp_dir("in-place");
    fs::create_dir_all(dir.join("assets")).unwrap();
    let pic = dir.join("assets/pic.png");
    fs::write(&pic, b"image bytes").unwrap();
    // copied onto itself, it would be emptied
    let (abs, rel) = copy_file_to_assets(s(&pic), s(&dir)).await;
    assert_eq!((abs, rel.as_str()), (s(&pic), "./assets/pic.png"));
    assert_eq!(fs::read(&pic).unwrap(), b"image bytes");
    fs::remove_dir_all(&dir).unwrap();
  }

  #[tokio::test]
  async fn assets_without_extension_and_missing_sources() {
    let dir = temp_dir("no-ext");
    fs::write(dir.join("LICENSE"), b"a").unwrap();
    fs::create_dir_all(dir.join("assets")).unwrap();
    fs::write(dir.join("assets/LICENSE"), b"b").unwrap();
    let (_, rel) = copy_file_to_assets(s(&dir.join("LICENSE")), s(&dir)).await;
    assert_eq!(rel, "./assets/LICENSE-1");
    let missing = copy_file_to_assets(s(&dir.join("nope.png")), s(&dir)).await;
    assert_eq!(missing, (String::new(), String::new()));
    fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn compares_the_content() {
    let dir = temp_dir("content");
    let (a, b, c) = (dir.join("a"), dir.join("b"), dir.join("c"));
    let big: Vec<u8> = (0..20_000u32).map(|i| (i % 251) as u8).collect();
    fs::write(&a, &big).unwrap();
    fs::write(&b, &big).unwrap();
    let mut other = big.clone();
    other[19_999] ^= 1;
    fs::write(&c, &other).unwrap();
    assert!(same_content(&a, &b));
    assert!(!same_content(&a, &c));
    assert!(!same_content(&a, &dir.join("missing")));
    fs::remove_dir_all(&dir).unwrap();
  }

  #[tokio::test]
  async fn create_file_keeps_an_existing_file() {
    let dir = temp_dir("create");
    let file = dir.join("sub/new.md");
    assert!(create_file(s(&file)).await);
    assert_eq!(fs::read_to_string(&file).unwrap(), "");
    fs::write(&file, "content").unwrap();
    assert!(create_file(s(&file)).await);
    assert_eq!(fs::read_to_string(&file).unwrap(), "content");
    fs::remove_dir_all(&dir).unwrap();
  }

  #[tokio::test]
  async fn reads_a_directory_with_its_count() {
    let dir = temp_dir("read-dir");
    fs::write(dir.join("a.md"), "A").unwrap();
    fs::write(dir.join("b.txt"), "B").unwrap();
    fs::create_dir_all(dir.join("sub")).unwrap();
    let data = read_directory(&s(&dir)).await.unwrap();
    assert_eq!(data.number_of_files, 3);
    let mut texts: Vec<(String, String)> = data
      .files
      .into_iter()
      .map(|f| (f.file_name, f.file_text))
      .collect();
    texts.sort();
    assert_eq!(
      texts,
      [("a.md", "A"), ("b.txt", "B"), ("sub", "")]
        .map(|(n, t)| (n.to_string(), t.to_string()))
    );
    fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn hidden_paths_in_the_dir() {
    let dir = Path::new("/home/me/.notes/ws");
    assert!(is_hidden_in(dir, Path::new("/home/me/.notes/ws/.git/HEAD")));
    assert!(is_hidden_in(
      dir,
      Path::new("/home/me/.notes/ws/reading/.gitignore")
    ));
    assert!(!is_hidden_in(
      dir,
      Path::new("/home/me/.notes/ws/writing/a.md")
    ));
    assert!(!is_hidden_in(dir, Path::new("/elsewhere/.x")));
  }

  #[test]
  fn moves_a_folder_out_beside_another() {
    let dir = temp_dir("move-out");
    let (from, to) = (dir.join("app"), dir.join("docs/ws"));
    fs::create_dir_all(from.join("writing")).unwrap();
    fs::create_dir_all(from.join(".mdsilo")).unwrap();
    fs::write(from.join(".mdsilo/workspace.json"), "{}").unwrap();
    // nothing of the user in it
    assert_eq!(move_out(&from, &to).unwrap(), to);
    assert!(from.exists() && !to.exists());

    fs::write(from.join("writing/a.md"), "a").unwrap();
    fs::create_dir_all(&to).unwrap();
    let out = move_out(&from, &to).unwrap();
    assert_eq!(out, dir.join("docs/ws-1"));
    assert_eq!(fs::read_to_string(out.join("writing/a.md")).unwrap(), "a");
    assert!(out.join(".mdsilo/workspace.json").exists());
    // not again
    assert!(!from.exists() && dir.join("app.moved").exists());
    assert_eq!(move_out(&from, &to).unwrap(), to);
    let _ = fs::remove_dir_all(dir);
  }

  #[cfg(unix)]
  #[test]
  fn moves_out_past_links_and_leaves_no_part() {
    use std::os::unix::fs::symlink;
    let dir = temp_dir("move-out-links");
    let (from, to) = (dir.join("app"), dir.join("ws"));
    fs::create_dir_all(from.join("sub")).unwrap();
    fs::write(from.join("a.md"), "a").unwrap();
    symlink(from.join("a.md"), from.join("b.md")).unwrap();
    symlink(&from, from.join("sub/loop")).unwrap();
    symlink(dir.join("gone"), from.join("dangling")).unwrap();
    assert_eq!(move_out(&from, &to).unwrap(), to);
    assert_eq!(fs::read_to_string(to.join("b.md")).unwrap(), "a");
    assert!(!to.join("sub/loop").exists() && !to.join("dangling").exists());
    assert!(!dir.join("ws.part").exists());
    let _ = fs::remove_dir_all(dir);
  }

  #[test]
  fn removes_the_others_after_one_missing() {
    let dir = temp_dir("remove-all");
    fs::write(dir.join("a.md"), "a").unwrap();
    let path = |name: &str| dir.join(name).display().to_string();
    assert!(!remove_all(&[path("gone.md"), path("a.md")]));
    assert!(!dir.join("a.md").exists());
    let _ = fs::remove_dir_all(dir);
  }

  #[test]
  fn kinds_of_missing_paths() {
    let missing = Path::new("/no/such/mdsilo/path");
    assert!(!is_dir(missing).unwrap());
    assert!(!is_file(missing).unwrap());
    let meta = get_simple_meta(file!());
    assert!(meta.is_err() || meta.unwrap().is_file);
  }

  #[test]
  fn opens_links_of_other_apps_but_not_dangerous_ones() {
    for ok in [
      "https://example.com",
      "mailto:a@b.c",
      "tel:+123",
      "zotero://select/items/ABC",
      "obsidian://open?vault=x",
      "/home/me/doc.pdf",
      "C:\\docs\\a.pdf",
      "file:///home/me/a.pdf",
    ] {
      assert!(is_safe_open_target(ok), "{ok}");
    }
    for bad in [
      "javascript:alert(1)",
      "smb://host/share",
      "ms-msdt:/id",
      "search-ms:query=x",
      "/home/me/run.sh",
      "C:\\x\\evil.exe",
      "",
    ] {
      assert!(!is_safe_open_target(bad), "{bad}");
    }
    assert!(is_safe_link("zotero://select/items/ABC"));
    assert!(!is_safe_link("file:///etc/passwd"));
    assert!(!is_safe_link("/etc/passwd"));
    assert!(!is_safe_link("vbscript:x"));
  }

  #[test]
  fn never_grants_a_whole_drive_or_home() {
    assert!(is_too_broad(Path::new("/")));
    assert!(is_too_broad(Path::new("relative/dir")));
    assert!(is_too_broad(Path::new("/no-such-dir/..")));
    if let Some(home) = dirs::home_dir() {
      assert!(is_too_broad(&home));
      assert!(is_too_broad(&home.join("no-such-dir/..")));
      assert!(!is_too_broad(&home.join("notes-workspace")));
    }
  }

  #[test]
  fn knows_the_storage_of_android_by_any_path() {
    for root in [
      "/storage",
      "/sdcard",
      "/storage/emulated/0",
      "/storage/self/primary",
      "/storage/1234-5678",
      "/mnt/sdcard",
      "/mnt/media_rw/1234-5678",
      "/mnt/user/0/primary",
      "/mnt/user/0/emulated/0",
      "/data/media/0",
    ] {
      assert!(is_shared_root(Path::new(root)), "{root}");
    }
    for dir in [
      "/storage/emulated/0/Documents",
      "/storage/1234-5678/notes",
      "/data/user/0/com.mdsilo.app/files/mdSilo",
      "/mnt/media_rw/1234-5678/notes",
    ] {
      assert!(!is_shared_root(Path::new(dir)), "{dir}");
    }
    let up = lexical(Path::new("/storage/emulated/0/Documents/.."));
    assert!(is_shared_root(&up));
  }
}
