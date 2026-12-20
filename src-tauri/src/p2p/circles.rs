//! The commands of circles (see circle.rs, docs/p2p-sharing.md §16): the
//! node runs while this device is in a circle, to sync and to serve.

use super::circle::{
  BookEntry, CircleBook, CircleInfo, Facets, Filters, Invite, MemberInfo,
};
use super::*;
use base64::Engine;
use iroh::{EndpointAddr, EndpointId};
use std::collections::HashSet;

/// waited for a member when probing it
const PROBE_WAIT: Duration = Duration::from_secs(3);
/// the most members probed at once
const MOST_PROBED: usize = 20;
/// the most members probed for who is online, in rounds of `MOST_PROBED`
const MOST_PROBED_ONLINE: usize = 60;
/// the holders of a book probed until so many are reached
const ENOUGH_HOLDERS: usize = 4;
/// the most members synced with each time: others the next time, the
/// catalogs going on from member to member
const MOST_SYNCED: usize = 24;
/// syncs at once
const SYNCS_AT_ONCE: usize = 16;
/// the holders asked for a cover, at most
const MOST_COVER_PEERS: usize = 6;

/// The list in a random order: another part of a large circle each time.
fn shuffled<T>(mut list: Vec<T>) -> Vec<T> {
  use std::sync::atomic::{AtomicU64, Ordering};
  static COUNT: AtomicU64 = AtomicU64::new(0);
  let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default() as u64;
  let mut x = nanos ^ COUNT.fetch_add(0x9E37_79B9_7F4A_7C15, Ordering::Relaxed) | 1;
  for i in (1..list.len()).rev() {
    // xorshift: not for secrets, only an order
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    list.swap(i, (x % (i as u64 + 1)) as usize);
  }
  list
}

/// A cover small enough for a catalog's blob: a JPEG, the smaller sizes
/// tried until one fits. Decoded once, if not too many pixels.
fn small_cover(bytes: &[u8]) -> Option<Vec<u8>> {
  let reader = image::ImageReader::new(std::io::Cursor::new(bytes))
    .with_guessed_format()
    .ok()?;
  let (w, h) = reader.into_dimensions().ok()?;
  if (w as u64).saturating_mul(h as u64) > crate::ebook::MAX_COVER_PIXELS {
    return None;
  }
  let image = image::load_from_memory(bytes).ok()?;
  for (height, quality) in [(240, 75), (180, 65), (120, 55)] {
    let scale = (height as f64 / image.height() as f64).min(1.0);
    let w = ((image.width() as f64 * scale).round() as u32).max(1);
    let h = ((image.height() as f64 * scale).round() as u32).max(1);
    let small = image
      .resize_exact(w, h, image::imageops::FilterType::Triangle)
      .to_rgb8();
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)
      .encode_image(&small)
      .ok()?;
    if out.len() <= circle::MAX_COVER_BYTES {
      return Some(out);
    }
  }
  None
}

/// A book of the library, checked and read to be published: before it is
/// hashed, not too big, not under DRM; its language, cover and library id.
struct Prepared {
  name: String,
  lang: Option<String>,
  cover: Option<Vec<u8>>,
  book_hash: Option<String>,
}

/// Blocking: file reads, a zip, an image decoded; off the async threads.
fn prepare(path: &Path) -> Result<Prepared> {
  let base = path
    .file_name()
    .and_then(|n| n.to_str())
    .unwrap_or_default();
  let name = manifest::safe_file_name(base)
    .filter(|n| manifest::is_book_name(n) && path.is_file())
    .ok_or_else(|| format!("Not a book: {}", path.display()))?;
  let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
  if size > manifest::MAX_BOOK_BYTES {
    return Err(format!("Too big to share: {}", path.display()));
  }
  if drm::is_protected(path) {
    return Err(format!("{base} is protected by DRM: it cannot be shared"));
  }
  let (lang, cover) = match crate::ebook::Book::open(path) {
    Ok((mut book, _)) => {
      let lang = book
        .meta(path)
        .language
        .and_then(|l| l.into_iter().find(|l| !l.trim().is_empty()));
      (lang, book.cover().and_then(|b| small_cover(&b)))
    }
    Err(_) => (None, None),
  };
  Ok(Prepared {
    name,
    lang,
    cover,
    book_hash: crate::books::partial_md5_file(path).ok(),
  })
}

/// Probe members, `MOST_PROBED` at once, in a random order, round after
/// round until `enough` are reached or `most` probed: those reached, how;
/// each told this node is a member, so it serves it the circle's books.
async fn probe(
  node: &Arc<Node>,
  store: &Arc<CircleStore>,
  circle: &str,
  peers: Vec<EndpointAddr>,
  enough: usize,
  most: usize,
) -> HashMap<EndpointId, PathKind> {
  let mut reached = HashMap::new();
  let peers: Vec<EndpointAddr> = shuffled(peers).into_iter().take(most).collect();
  for round in peers.chunks(MOST_PROBED) {
    let mut tasks = tokio::task::JoinSet::new();
    for peer in round.iter().cloned() {
      node.remember(&peer);
      let (node, store, circle) = (node.clone(), store.clone(), circle.to_string());
      tasks.spawn(async move {
        let id = peer.id;
        let kind = node
          .probe_circle(&store, &circle, peer, PROBE_WAIT)
          .await
          .ok();
        (id, kind)
      });
    }
    while let Some(Ok((id, kind))) = tasks.join_next().await {
      if let Some(kind) = kind {
        reached.insert(id, kind);
      }
    }
    if reached.len() >= enough {
      break;
    }
  }
  reached
}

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
    let at_once = Arc::new(tokio::sync::Semaphore::new(SYNCS_AT_ONCE));
    for id in ids {
      let mut tasks = tokio::task::JoinSet::new();
      // a large circle: some members each time, a few at once, not all
      let mut peers = store.peers(&id, &me);
      if peers.len() > MOST_SYNCED {
        peers = shuffled(peers);
        peers.truncate(MOST_SYNCED);
      }
      for peer in peers {
        node.remember(&peer);
        let (node, store, id) = (node.clone(), store.clone(), id.clone());
        let at_once = at_once.clone();
        tasks.spawn(async move {
          let _turn = at_once.acquire_owned().await.ok()?;
          // bounded inside: reaching it, then each frame and the whole
          node.sync_circle(&store, &id, peer).await.ok()
        });
      }
      let mut changed = 0;
      while let Some(Ok(n)) = tasks.join_next().await {
        changed += n.unwrap_or(0);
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
  let store = {
    let mut inner = p2p.0.lock().await;
    let node = p2p.node(&mut inner).await?;
    // before joining: nothing written for an invite of one's own
    if invite.peers.iter().any(|p| p.id.to_string() == node.id()) {
      return Err("This invite is of this device".into());
    }
    let profile = inner.profile(node.id());
    inner.circles.join(&invite, profile)?;
    for peer in &invite.peers {
      node.remember(peer);
    }
    inner.circles.clone()
  };
  p2p.sync_circles(Some(invite.circle.clone())).await;
  let inner = p2p.0.lock().await;
  if let Some(node) = &inner.node {
    node.set_allow(inner.allow());
  }
  store
    .info(&invite.circle)
    .ok_or_else(|| "No such circle".into())
}

/// Leave a circle: told to the members reached (no book, no node, gone),
/// then all of it forgotten here.
#[tauri::command]
pub async fn circle_leave(p2p: State<'_, P2p>, id: String) -> Result<()> {
  let store = p2p.0.lock().await.circles.clone();
  if store.info(&id).is_none() {
    return Err("No such circle".into());
  }
  if store.writable(&id) {
    store.mark_left(&id)?;
    p2p.sync_circles(Some(id.clone())).await;
  }
  let inner = p2p.0.lock().await;
  inner.circles.leave(&id)?;
  if let Some(node) = inner.node.clone() {
    node.forget_circle(&id);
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
  // the lock held only to get the node: books are big to read and hash
  let (node, store, _busy) = {
    let mut inner = p2p.0.lock().await;
    if !inner.circles.writable(&id) {
      return Err("This circle is read only for you".into());
    }
    let node = p2p.node(&mut inner).await?;
    (node, inner.circles.clone(), inner.hold())
  };
  let mut entries = Vec::new();
  // the blobs tagged by this call: untagged if it fails
  let mut tagged = Vec::new();
  let made: Result<()> = async {
    for item in &items {
      let path = PathBuf::from(&item.path);
      let read = path.clone();
      let book = tauri::async_runtime::spawn_blocking(move || prepare(&read))
        .await
        .map_err(|e| e.to_string())??;
      let (hash, size) = node.add_book(&id, &path).await?;
      tagged.push(hash);
      if size > manifest::MAX_BOOK_BYTES {
        return Err(format!("Too big to share: {}", item.path));
      }
      let cover = match book.cover {
        Some(bytes) => {
          let cover = node.add_cover(&id, bytes).await?;
          tagged.push(cover);
          Some(cover.to_hex().to_string())
        }
        None => None,
      };
      entries.push(BookEntry {
        hash: hash.to_hex().to_string(),
        title: item
          .title
          .clone()
          .filter(|t| !t.trim().is_empty())
          .unwrap_or_else(|| book.name.clone()),
        authors: item.authors.clone(),
        lang: book.lang,
        format: book
          .name
          .rsplit_once('.')
          .map(|(_, ext)| ext.to_ascii_lowercase()),
        size,
        book_hash: book.book_hash,
        cover,
        name: book.name,
        published_at: chrono::Utc::now().to_rfc3339(),
        text: String::new(),
      });
    }
    Ok(())
  }
  .await;
  if let Err(e) = made {
    // those published before (the same book again) keep their tag
    let kept = store.my_keys();
    for hash in tagged {
      if !kept.contains(&format!("{id}/{}", hash.to_hex())) {
        let _ = node.untag_book(&id, hash).await;
      }
    }
    return Err(e);
  }
  let count = store.publish(&id, entries)?;
  let inner = p2p.0.lock().await;
  if let Some(node) = &inner.node {
    node.set_allow(inner.allow());
  }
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

/// The books of the circles (or one) matching the words and the filters,
/// searched here: the words go to nobody.
#[tauri::command]
pub async fn circle_search(
  p2p: State<'_, P2p>,
  query: String,
  circle: Option<String>,
  filters: Option<Filters>,
) -> Result<Vec<CircleBook>> {
  let store = p2p.0.lock().await.circles.clone();
  Ok(store.search(&query, circle.as_deref(), &filters.unwrap_or_default()))
}

/// The circles looked at by the user: the books seen in them so far no
/// longer new.
#[tauri::command]
pub async fn circle_viewed(p2p: State<'_, P2p>, ids: Vec<String>) -> Result<()> {
  let store = p2p.0.lock().await.circles.clone();
  tauri::async_runtime::spawn_blocking(move || store.viewed(&ids))
    .await
    .map_err(|e| e.to_string())
}

/// The formats and languages of the books of the circles (or one), to
/// filter the search by.
#[tauri::command]
pub async fn circle_facets(
  p2p: State<'_, P2p>,
  circle: Option<String>,
) -> Result<Facets> {
  let store = p2p.0.lock().await.circles.clone();
  Ok(store.facets(circle.as_deref()))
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
    if inner.receiving.contains_key(&id) {
      return Err("This download is going on already".into());
    }
    (p2p.node(&mut inner).await?, inner.circles.clone())
  };
  let (entry, holders) = store
    .holders(&circle, &hash, &node.id())
    .ok_or("This book is not in the circle any more")?;
  let mut seen = HashSet::new();
  let peers: Vec<EndpointId> = holders
    .iter()
    .filter_map(|h| EndpointId::from_str(h).ok())
    .filter(|h| seen.insert(*h))
    .collect();
  if peers.is_empty() {
    return Err("No other member holds this book".into());
  }
  let relay_ok = relay_ok.unwrap_or(false);
  let inbox = p2p_dir()?.join("inbox").join(&id);
  {
    // checked and reserved at once: two asks of one id, one download
    let mut inner = p2p.0.lock().await;
    if inner.receiving.contains_key(&id) {
      return Err("This download is going on already".into());
    }
    inner.receiving.insert(id.clone(), None);
  }
  let task_id = id.clone();
  // probed and got in one task, canceled as one by `receive_cancel`
  let task = tauri::async_runtime::spawn(async move {
    // who is online, how reached; also telling them this node is a member
    let addrs = peers.iter().map(|p| EndpointAddr::new(*p)).collect();
    let reached =
      probe(&node, &store, &circle, addrs, ENOUGH_HOLDERS, usize::MAX).await;
    if reached.is_empty() {
      return Err("No member holding this book is online".to_string());
    }
    // direct ones first
    let mut usable: Vec<(EndpointId, PathKind)> = reached
      .into_iter()
      .filter(|(_, kind)| relay_ok || *kind != PathKind::Relay)
      .collect();
    if usable.is_empty() {
      return Err(node::RELAY_STOP.into());
    }
    usable.sort_by_key(|(_, kind)| *kind == PathKind::Relay);
    let mut last = std::time::Instant::now();
    let mut tell = |done: u64, path: PathKind| {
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
    };
    let mut last_err = String::new();
    // a holder fallen back to a relay: the others tried, asked at the end
    let mut relayed = false;
    if usable.len() > 1 {
      // split between them; if that fails, one by one
      let kind = if usable.iter().any(|(_, k)| *k == PathKind::Relay) {
        PathKind::Relay
      } else {
        usable[0].1
      };
      let ids = usable.iter().map(|(id, _)| *id).collect();
      match node
        .fetch_book_from_many(
          ids,
          blake3,
          &entry.name,
          entry.size,
          &inbox,
          relay_ok,
          |done, _| tell(done, kind),
        )
        .await
      {
        Ok(received) => return Ok(vec![received]),
        // bigger than any holder tells: the same from each of them
        Err(e) if e == node::TOO_BIG => return Err(e),
        Err(e) => {
          relayed |= e == node::RELAY_STOP;
          last_err = e;
        }
      }
    }
    for (peer, _) in usable {
      let res = node
        .fetch_book(
          EndpointAddr::new(peer),
          blake3,
          &entry.name,
          entry.size,
          &inbox,
          relay_ok,
          &mut tell,
        )
        .await;
      match res {
        Ok(received) => return Ok(vec![received]),
        // too big: the same from any
        Err(e) if e == node::TOO_BIG => return Err(e),
        // through a relay: the next holder may be direct
        Err(e) if e == node::RELAY_STOP => relayed = true,
        Err(e) => last_err = e,
      }
    }
    // none direct: asked before going through a relay
    if relayed {
      return Err(node::RELAY_STOP.into());
    }
    Err(format!("No holder could send the book: {last_err}"))
  });
  p2p.hold_task(&id, task.inner().abort_handle()).await;
  let res = task.await;
  let mut inner = p2p.0.lock().await;
  inner.receiving.remove(&id);
  p2p.received(&mut inner).await;
  res.unwrap_or_else(|_| Err("Canceled".into()))
}

/// The members of a circle online, by node id: how each is reached. The
/// ones probed told this node is a member.
#[tauri::command]
pub async fn circle_online(
  p2p: State<'_, P2p>,
  id: String,
) -> Result<HashMap<String, PathKind>> {
  let (node, store) = {
    let mut inner = p2p.0.lock().await;
    (p2p.node(&mut inner).await?, inner.circles.clone())
  };
  let peers = store.peers(&id, &node.id());
  let reached =
    probe(&node, &store, &id, peers, MOST_PROBED, MOST_PROBED_ONLINE).await;
  Ok(
    reached
      .into_iter()
      .map(|(id, kind)| (id.to_string(), kind))
      .collect(),
  )
}

/// The members of a circle whose catalogs are known.
#[tauri::command]
pub async fn circle_members(
  p2p: State<'_, P2p>,
  id: String,
) -> Result<Vec<MemberInfo>> {
  Ok(p2p.0.lock().await.circles.members(&id))
}

/// A member removed (or let back), by the creator: its books hidden, its
/// devices not served by the members' apps once synced.
#[tauri::command]
pub async fn circle_block(
  p2p: State<'_, P2p>,
  id: String,
  author: String,
  blocked: bool,
) -> Result<()> {
  p2p.0.lock().await.circles.block(&id, &author, blocked)?;
  p2p.sync_later(id);
  Ok(())
}

/// A circle made anew, for removed members to lose it for good: this
/// device's books in the new one, withdrawn from the old one, which is
/// left. The new circle, with no member yet.
#[tauri::command]
pub async fn circle_rebuild(p2p: State<'_, P2p>, id: String) -> Result<CircleInfo> {
  let (node, store, made) = {
    let mut inner = p2p.0.lock().await;
    let node = p2p.node(&mut inner).await?;
    let profile = inner.profile(node.id());
    let made = inner.circles.rebuild(&id, profile)?;
    (node, inner.circles.clone(), made)
  };
  for key in store.my_keys() {
    if let Some(hash) = key
      .strip_prefix(&format!("{}/", made.id))
      .and_then(|h| iroh_blobs::Hash::from_str(h).ok())
    {
      node.tag_book(&made.id, hash).await?;
    }
  }
  store.mark_left(&id)?;
  p2p.sync_circles(Some(id.clone())).await;
  let inner = p2p.0.lock().await;
  inner.circles.leave(&id)?;
  node.forget_circle(&id);
  node.set_allow(inner.allow());
  node.keep_books(&inner.circles.my_keys()).await?;
  Ok(made)
}

/// The cover of a book of a circle, a data URL: from the store, else from
/// a holder.
#[tauri::command]
pub async fn circle_cover(
  p2p: State<'_, P2p>,
  circle: String,
  hash: String,
  online: Option<Vec<String>>,
) -> Result<String> {
  let (node, store) = {
    let mut inner = p2p.0.lock().await;
    (p2p.node(&mut inner).await?, inner.circles.clone())
  };
  let (entry, holders) = store
    .holders(&circle, &hash, &node.id())
    .ok_or("This book is not in the circle any more")?;
  let cover = entry.cover.as_deref().ok_or("No cover")?;
  let cover = iroh_blobs::Hash::from_str(cover).map_err(|_| "No cover")?;
  // the holders known online first, a few: not each offline one waited for
  let online = online.unwrap_or_default();
  let mut seen = HashSet::new();
  let mut peers: Vec<EndpointId> = holders
    .iter()
    .filter_map(|h| EndpointId::from_str(h).ok())
    .filter(|p| seen.insert(*p))
    .collect();
  peers.sort_by_key(|p| !online.contains(&p.to_string()));
  peers.truncate(MOST_COVER_PEERS);
  let bytes = node
    .small_blob(cover, &peers, circle::MAX_COVER_BYTES as u64)
    .await?;
  let data = base64::engine::general_purpose::STANDARD.encode(bytes);
  Ok(format!("data:image/jpeg;base64,{data}"))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn shuffles_lists() {
    let list: Vec<u32> = (0..50).collect();
    let mut once = shuffled(list.clone());
    assert_ne!(once, list, "50! orders: the same one is not drawn");
    once.sort();
    assert_eq!(once, list);
    assert!(shuffled(Vec::<u32>::new()).is_empty());
  }
}
