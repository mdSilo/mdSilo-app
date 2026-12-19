//! The commands of circles (see circle.rs, docs/p2p-sharing.md §16): the
//! node runs while this device is in a circle, to sync and to serve.

use super::circle::{BookEntry, CircleBook, CircleInfo, Invite};
use super::*;
use std::collections::HashSet;

/// waited for a member when syncing
const SYNC_WAIT: Duration = Duration::from_secs(8);

impl P2p {
  /// The circles synced by others told to the frontend (`p2p://circles`).
  pub(super) fn tell_circles_later(&self, mut rx: mpsc::UnboundedReceiver<String>) {
    let this = self.clone();
    tauri::async_runtime::spawn(async move {
      while let Some(id) = rx.recv().await {
        let app = this.0.lock().await.app.clone();
        if let Some(app) = app {
          let _ = app.emit(CIRCLES_EVENT, id);
        }
      }
    });
  }

  /// Sync the circles (or one) with their members reached: the catalogs
  /// got, how many. Not holding the lock while syncing.
  pub(super) async fn sync_circles(&self, only: Option<String>) -> usize {
    let (node, store, app) = {
      let inner = self.0.lock().await;
      let Some(node) = inner.node.clone() else {
        return 0;
      };
      (node, inner.circles.clone(), inner.app.clone())
    };
    let me = node.id();
    let ids: Vec<String> = match only {
      Some(id) => vec![id],
      None => store.ids(),
    };
    let mut got = 0;
    for id in ids {
      let mut tasks = tokio::task::JoinSet::new();
      for peer in store.peers(&id, &me) {
        let (node, store, id) = (node.clone(), store.clone(), id.clone());
        tasks.spawn(async move {
          tokio::time::timeout(SYNC_WAIT, node.sync_circle(&store, &id, peer))
            .await
            .ok()
            .and_then(|r| r.ok())
            .unwrap_or(0)
        });
      }
      let mut changed = 0;
      while let Some(Ok(n)) = tasks.join_next().await {
        changed += n;
      }
      if changed > 0
        && let Some(app) = &app
      {
        let _ = app.emit(CIRCLES_EVENT, id.clone());
      }
      got += changed;
    }
    // members removed, books withdrawn by others: what is served stays ours
    let inner = self.0.lock().await;
    if let Some(node) = &inner.node {
      node.set_allow(inner.allow());
    }
    got
  }

  fn sync_later(&self, id: String) {
    let this = self.clone();
    tauri::async_runtime::spawn(async move {
      this.sync_circles(Some(id)).await;
    });
  }
}

#[tauri::command]
pub async fn circle_list(p2p: State<'_, P2p>) -> Result<Vec<CircleInfo>> {
  Ok(p2p.0.lock().await.circles.list())
}

#[tauri::command]
pub async fn circle_create(
  p2p: State<'_, P2p>,
  name: String,
  description: Option<String>,
) -> Result<CircleInfo> {
  let mut inner = p2p.0.lock().await;
  let node = p2p.node(&mut inner).await?;
  let profile = inner.profile(node.id());
  inner
    .circles
    .create(&name, description.as_deref().unwrap_or_default(), profile)
}

/// An invite: a member one (to publish, and invite) or a read-only one.
#[tauri::command]
pub async fn circle_invite(
  p2p: State<'_, P2p>,
  id: String,
  read_only: bool,
) -> Result<String> {
  let (node, store) = {
    let mut inner = p2p.0.lock().await;
    (p2p.node(&mut inner).await?, inner.circles.clone())
  };
  let addr = node.addr().await;
  store.invite(&id, read_only, vec![addr])
}

/// Join a circle by an invite, its catalog synced from the inviter.
#[tauri::command]
pub async fn circle_join(p2p: State<'_, P2p>, invite: String) -> Result<CircleInfo> {
  let invite = Invite::decode(&invite)?;
  let (node, store) = {
    let mut inner = p2p.0.lock().await;
    let node = p2p.node(&mut inner).await?;
    let profile = inner.profile(node.id());
    inner.circles.join(&invite, profile)?;
    (node, inner.circles.clone())
  };
  if invite.peers.iter().any(|p| p.id.to_string() == node.id()) {
    return Err("This invite is of this device".into());
  }
  p2p.sync_circles(Some(invite.circle.clone())).await;
  let inner = p2p.0.lock().await;
  if let Some(node) = &inner.node {
    node.set_allow(inner.allow());
  }
  store
    .info(&invite.circle)
    .ok_or_else(|| "No such circle".into())
}

/// Leave a circle: this device's books withdrawn (told to the members
/// reached), then all of it forgotten here.
#[tauri::command]
pub async fn circle_leave(p2p: State<'_, P2p>, id: String) -> Result<()> {
  let store = p2p.0.lock().await.circles.clone();
  if store.writable(&id) {
    store.write_mine(&id, |b| b.books.clear())?;
    p2p.sync_circles(Some(id.clone())).await;
  }
  let inner = p2p.0.lock().await;
  inner.circles.leave(&id)?;
  if let Some(node) = inner.node.clone() {
    node.set_allow(inner.allow());
    node.keep_books(&inner.circles.my_keys()).await?;
  }
  Ok(())
}

/// Publish books of the library in a circle: their entries in this
/// device's catalog, the files served from where they are. How many.
#[tauri::command]
pub async fn circle_publish(
  p2p: State<'_, P2p>,
  id: String,
  items: Vec<ShareItem>,
) -> Result<usize> {
  let mut inner = p2p.0.lock().await;
  if !inner.circles.writable(&id) {
    return Err("This circle is read only for you".into());
  }
  let node = p2p.node(&mut inner).await?;
  let mut entries = Vec::new();
  for item in &items {
    let path = PathBuf::from(&item.path);
    let base = path
      .file_name()
      .and_then(|n| n.to_str())
      .unwrap_or_default();
    let name = manifest::safe_file_name(base)
      .filter(|n| manifest::is_book_name(n) && path.is_file())
      .ok_or_else(|| format!("Not a book: {}", item.path))?;
    if drm::is_protected(&path) {
      return Err(format!("{base} is protected by DRM: it cannot be shared"));
    }
    let (hash, size) = node.add_book(&id, &path).await?;
    if size > manifest::MAX_BOOK_BYTES {
      return Err(format!("Too big to share: {}", item.path));
    }
    entries.push(BookEntry {
      hash: hash.to_hex().to_string(),
      title: item
        .title
        .clone()
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| name.clone()),
      authors: item.authors.clone(),
      lang: None,
      format: name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase()),
      size,
      book_hash: crate::books::partial_md5_file(&path).ok(),
      name,
      published_at: chrono::Utc::now().to_rfc3339(),
    });
  }
  let count = inner.circles.publish(&id, entries)?;
  node.set_allow(inner.allow());
  drop(inner);
  p2p.sync_later(id);
  Ok(count)
}

/// Withdraw books from a circle: not listed, not served any more.
#[tauri::command]
pub async fn circle_unpublish(
  p2p: State<'_, P2p>,
  id: String,
  hashes: Vec<String>,
) -> Result<()> {
  let inner = p2p.0.lock().await;
  inner.circles.unpublish(&id, &hashes)?;
  if let Some(node) = inner.node.clone() {
    node.set_allow(inner.allow());
    node.keep_books(&inner.circles.my_keys()).await?;
  }
  drop(inner);
  p2p.sync_later(id);
  Ok(())
}

/// The books of the circles (or one) matching the words, searched here:
/// the words go to nobody.
#[tauri::command]
pub async fn circle_search(
  p2p: State<'_, P2p>,
  query: String,
  circle: Option<String>,
) -> Result<Vec<CircleBook>> {
  let store = p2p.0.lock().await.circles.clone();
  Ok(store.search(&query, circle.as_deref()))
}

/// Sync now, with the members reached: the catalogs got, how many.
#[tauri::command]
pub async fn circle_sync(p2p: State<'_, P2p>, id: Option<String>) -> Result<usize> {
  {
    let mut inner = p2p.0.lock().await;
    p2p.node(&mut inner).await?;
  }
  Ok(p2p.sync_circles(id).await)
}

/// Get a book of a circle from one of its holders, into the inbox, telling
/// the progress by `p2p://progress` with `id` (made by the caller, to
/// cancel by `receive_cancel`); then imported, then `receive_clear`.
#[tauri::command]
pub async fn circle_download(
  app: AppHandle,
  p2p: State<'_, P2p>,
  id: String,
  circle: String,
  hash: String,
  relay_ok: Option<bool>,
) -> Result<Vec<Received>> {
  if !is_id(&id) {
    return Err("No such download".into());
  }
  let blake3 = iroh_blobs::Hash::from_str(&hash).map_err(|_| "Not a book hash")?;
  let (node, store) = {
    let mut inner = p2p.0.lock().await;
    (p2p.node(&mut inner).await?, inner.circles.clone())
  };
  let (entry, holders) = store
    .holders(&circle, &hash, &node.id())
    .ok_or("This book is not in the circle any more")?;
  let mut seen = HashSet::new();
  let peers: Vec<iroh::EndpointId> = holders
    .iter()
    .filter_map(|h| iroh::EndpointId::from_str(h).ok())
    .filter(|h| seen.insert(*h))
    .collect();
  if peers.is_empty() {
    return Err("No other member holds this book".into());
  }
  let inbox = p2p_dir()?.join("inbox").join(&id);
  let task_id = id.clone();
  let task = tauri::async_runtime::spawn(async move {
    let mut last_err = String::new();
    for peer in peers {
      let mut last = std::time::Instant::now();
      let res = node
        .fetch_book(
          iroh::EndpointAddr::new(peer),
          blake3,
          &entry.name,
          entry.size,
          &inbox,
          relay_ok.unwrap_or(false),
          |done, path| {
            if last.elapsed() >= Duration::from_millis(200) {
              last = std::time::Instant::now();
              let _ = app.emit(
                PROGRESS_EVENT,
                Progress {
                  id: task_id.clone(),
                  done,
                  total: entry.size,
                  path,
                },
              );
            }
          },
        )
        .await;
      match res {
        Ok(received) => return Ok(vec![received]),
        // asked before going through a relay: not another holder
        Err(e) if e == node::RELAY_STOP => return Err(e),
        Err(e) => last_err = e,
      }
    }
    Err(format!("No holder could send the book: {last_err}"))
  });
  p2p
    .0
    .lock()
    .await
    .receiving
    .insert(id.clone(), task.inner().abort_handle());
  let res = task.await;
  p2p.0.lock().await.receiving.remove(&id);
  res.unwrap_or_else(|_| Err("Canceled".into()))
}
