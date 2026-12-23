//! Share books with other devices, peer to peer, with iroh: no server of
//! ours between, see docs/p2p-sharing.md.
//!
//! - identity.rs: the secret key of this device as a node.
//! - manifest.rs: what a share tells it holds, made safe.
//! - shares.rs: the books being shared, until when, what may be got.
//! - node.rs: the iroh endpoint and blob store; shares and receives.
//! - config.rs: the settings, how the node finds others.
//! - offer.rs: books sent to a device, the devices nearby.
//! - circle.rs: circles, their catalogs and sync; circles.rs: their commands.
//!
//! The node runs only while there is something to share or receive: started
//! when needed, stopped when the last share ends (checked every minute).
//! All in `<data dir>/p2p/`: `secret.key`, `config.json`, `blobs/`, `shares.json`,
//! `inbox/<id>/` (the books received, until imported into the workspace).

pub mod circle;
pub mod circles;
pub mod config;
pub mod drm;
pub mod identity;
pub mod manifest;
pub mod node;
pub mod offer;
pub mod shares;

use circle::{CircleStore, Profile};
use config::Config;
use iroh_blobs::ticket::BlobTicket;
use iroh_tickets::Ticket;
use manifest::{Item, ItemKind, Manifest, Sender};
use node::{Node, PathKind, Pending, Received};
use offer::{Answer, Hello, Incoming, Offer};
use serde::{Deserialize, Serialize};
use shares::{Share, Shares};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{Mutex, mpsc, oneshot};
use tokio::task::AbortHandle;

/// the prefix of a ticket of mdSilo, before iroh's
const TICKET_PREFIX: &str = "mdsilo:";
const SWEEP_INTERVAL: Duration = Duration::from_secs(60);
const PROGRESS_EVENT: &str = "p2p://progress";
const OFFER_EVENT: &str = "p2p://offer";
const CIRCLES_EVENT: &str = "p2p://circles";
/// the circles synced every so many sweeps (minutes)
const SYNC_EVERY: u32 = 5;
/// books sent to a device: shared so long, to be got
const SENT_EXPIRES_IN: i64 = 60 * 60;

type Result<T> = std::result::Result<T, String>;

fn now() -> i64 {
  chrono::Utc::now().timestamp()
}

fn p2p_dir() -> Result<PathBuf> {
  crate::storage::data_dir()
    .map(|d| d.join("p2p"))
    .ok_or_else(|| "No data dir".to_string())
}

#[derive(Default)]
struct Inner {
  app: Option<AppHandle>,
  node: Option<Arc<Node>>,
  config: Config,
  circles: Arc<CircleStore>,
  shares: Shares,
  /// shares of others previewed, by id
  pending: HashMap<String, Arc<Pending>>,
  /// transfers going on, by id: reserved (None) before their task is made,
  /// so one id is got once
  receiving: HashMap<String, Option<AbortHandle>>,
  /// offers of others waiting for the user, by id
  offers: HashMap<String, oneshot::Sender<Answer>>,
  /// books being sent to a device, by the id the frontend gave: waiting for
  /// its answer (`Some`), or the share still being made (`None`)
  sending: HashMap<String, Option<AbortHandle>>,
  /// a sweeper running
  sweeping: bool,
  /// the network changed while receiving: the node to start anew after
  stale: bool,
  /// commands using the node outside the lock (a preview, the devices
  /// nearby, a download): it is not stopped meanwhile
  busy: Arc<AtomicUsize>,
}

/// The node in use while held, see `Inner::busy`
struct Busy(Arc<AtomicUsize>);

impl Drop for Busy {
  fn drop(&mut self) {
    self.0.fetch_sub(1, Ordering::SeqCst);
  }
}

impl Inner {
  /// The node kept running until this is dropped.
  fn hold(&self) -> Busy {
    self.busy.fetch_add(1, Ordering::SeqCst);
    Busy(self.busy.clone())
  }

  /// The node still the one got before, not restarted meanwhile.
  fn same_node(&self, node: &Arc<Node>) -> bool {
    self.node.as_ref().is_some_and(|n| Arc::ptr_eq(n, node))
  }

  fn is_idle(&self) -> bool {
    self.busy.load(Ordering::SeqCst) == 0
      && self.shares.list.is_empty()
      && self.pending.is_empty()
      && self.receiving.is_empty()
      && self.offers.is_empty()
      && self.sending.is_empty()
      && !self.config.listen
      && self.circles.is_empty()
  }

  /// What may be got from this node: the shares, the books of circles
  fn allow(&self) -> shares::Allow {
    // the books of circles checked by the node, for members only
    self.shares.allow(now())
  }

  /// this device in the circles it publishes in
  fn profile(&self, node_id: String) -> Profile {
    let name = self.config.display_name.trim();
    Profile {
      name: (!name.is_empty()).then(|| name.to_string()),
      node_ids: vec![node_id],
    }
  }

  /// what this device tells who says hello
  fn hello(&self) -> Hello {
    let name = self.config.display_name.trim();
    Hello {
      name: (!name.is_empty()).then(|| name.to_string()),
      accepting: self.config.listen,
    }
  }
}

/// The state of P2P sharing, managed by Tauri
#[derive(Clone)]
pub struct P2p(Arc<Mutex<Inner>>);

impl Default for P2p {
  fn default() -> Self {
    let dir = p2p_dir().ok();
    let shares = dir
      .as_ref()
      .map(|d| Shares::load(&d.join("shares.json")))
      .unwrap_or_default();
    let config = dir
      .as_ref()
      .map(|d| Config::load(&d.join("config.json")))
      .unwrap_or_default();
    let circles = Arc::new(match &dir {
      Some(d) => CircleStore::open(&d.join("circles")),
      None => CircleStore::open(&std::env::temp_dir().join("mdsilo-no-circles")),
    });
    Self(Arc::new(Mutex::new(Inner {
      shares,
      config,
      circles,
      ..Default::default()
    })))
  }
}

impl P2p {
  /// The node, started if not yet.
  async fn node(&self, inner: &mut Inner) -> Result<Arc<Node>> {
    if let Some(node) = &inner.node {
      return Ok(node.clone());
    }
    if !inner.config.enabled {
      return Err("Sharing is off, see Settings".into());
    }
    let dir = p2p_dir()?;
    let key = identity::load_or_create(&dir.join("secret.key"))
      .map_err(|e| e.to_string())?;
    let net = inner.config.net();
    let node = Arc::new(
      Node::start_with(&dir.join("blobs"), key, &net, inner.circles.clone()).await?,
    );
    inner.circles.refresh_profiles(&inner.profile(node.id()));
    if let Err(e) = node.keep_books(&inner.circles.my_keys()).await {
      crate::storage::log_error(format!("Error on [p2p keep books]: {e}"));
    }
    if let Some(rx) = node.take_circle_changes() {
      self.tell_circles_later(rx);
    }
    if !inner.circles.is_empty() {
      let this = self.clone();
      tauri::async_runtime::spawn(async move {
        this.sync_circles(None).await;
      });
    }
    inner.shares.prune(now());
    save_shares(&inner.shares);
    let ids: Vec<String> = inner.shares.list.iter().map(|s| s.id.clone()).collect();
    if let Err(e) = node.keep_shares(&ids).await {
      crate::storage::log_error(format!("Error on [p2p keep shares]: {e}"));
    }
    node.set_allow(inner.allow());
    node.set_hello(inner.hello());
    if let Some(rx) = node.take_offers() {
      self.answer_later(rx);
    }
    if let Some(rx) = node.take_downloads() {
      self.count_later(rx);
    }
    inner.node = Some(node.clone());
    inner.stale = false;
    if !inner.sweeping {
      inner.sweeping = true;
      self.sweep_later();
    }
    Ok(node)
  }

  /// Every minute: the expired shares stopped, the node too once idle.
  fn sweep_later(&self) {
    let this = self.clone();
    tauri::async_runtime::spawn(async move {
      let mut sweeps = 0u32;
      loop {
        tokio::time::sleep(SWEEP_INTERVAL).await;
        sweeps += 1;
        if sweeps.is_multiple_of(SYNC_EVERY) {
          let this = this.clone();
          tauri::async_runtime::spawn(async move {
            this.sync_circles(None).await;
          });
        }
        let mut inner = this.0.lock().await;
        let Some(node) = inner.node.clone() else {
          inner.sweeping = false;
          return;
        };
        let expired = inner.shares.prune(now());
        if !expired.is_empty() {
          for id in &expired {
            let _ = node.remove_share(id).await;
          }
          node.set_allow(inner.allow());
          save_shares(&inner.shares);
        }
        if inner.is_idle() {
          inner.node = None;
          inner.sweeping = false;
          drop(inner);
          node.shutdown().await;
          return;
        }
      }
    });
  }

  /// The devices counted by the node as having got a share, saved.
  fn count_later(&self, mut rx: mpsc::UnboundedReceiver<(String, String)>) {
    let this = self.clone();
    tauri::async_runtime::spawn(async move {
      while let Some((id, peer)) = rx.recv().await {
        let mut inner = this.0.lock().await;
        if inner.shares.count(&id, &peer) {
          save_shares(&inner.shares);
        }
      }
    });
  }

  /// The offers of others told to the user (`p2p://offer`), to answer by
  /// `offer_answer`; declined if not in time, or too many.
  fn answer_later(&self, mut rx: mpsc::Receiver<Incoming>) {
    let this = self.clone();
    tauri::async_runtime::spawn(async move {
      while let Some(incoming) = rx.recv().await {
        let mut inner = this.0.lock().await;
        let Some(app) = inner.app.clone() else {
          let _ = incoming.reply.send(Answer::no("off"));
          continue;
        };
        // as many waiting as the queue allows: more declined, not told
        inner.offers.retain(|_, reply| !reply.is_closed());
        if inner.offers.len() >= offer::QUEUE {
          let _ = incoming.reply.send(Answer::no("busy"));
          continue;
        }
        let id = new_id();
        let event = OfferEvent {
          id: id.clone(),
          mine: inner.config.is_mine(&incoming.from),
          from: incoming.from,
          from_name: incoming.offer.from_name,
          titles: incoming.offer.titles,
          size: incoming.offer.size,
          ticket: incoming.offer.ticket,
        };
        inner.offers.insert(id.clone(), incoming.reply);
        drop(inner);
        let _ = app.emit(OFFER_EVENT, event);
        // not answered: the sender told so by the protocol, here forgotten
        let this = this.clone();
        tauri::async_runtime::spawn(async move {
          tokio::time::sleep(offer::ANSWER_WAIT).await;
          this.0.lock().await.offers.remove(&id);
        });
      }
    });
  }

  /// At launch: the node started if books are still shared, or books sent
  /// are taken.
  pub fn resume(&self, app: AppHandle) {
    let this = self.clone();
    tauri::async_runtime::spawn(async move {
      let mut inner = this.0.lock().await;
      inner.app = Some(app);
      inner.shares.prune(now());
      let circles = !inner.circles.is_empty();
      if inner.config.enabled
        && (!inner.shares.list.is_empty() || inner.config.listen || circles)
        && let Err(e) = this.node(&mut inner).await
      {
        crate::storage::log_error(format!("Error on [p2p resume]: {e}"));
      }
    });
  }

  /// At exit: peers told the node is gone.
  pub fn shutdown_blocking(&self) {
    let this = self.clone();
    // at most 2s, a share being made holding the lock or not
    tauri::async_runtime::block_on(async move {
      let _ = tokio::time::timeout(Duration::from_secs(2), async move {
        let node = this.0.lock().await.node.take();
        if let Some(node) = node {
          node.shutdown().await;
        }
      })
      .await;
    });
  }
}

impl P2p {
  /// The task of a transfer reserved by its id, held to cancel it; aborted
  /// now if canceled while being made.
  pub(super) async fn hold_task(&self, id: &str, task: AbortHandle) {
    match self.0.lock().await.receiving.get_mut(id) {
      Some(slot) => *slot = Some(task),
      None => task.abort(),
    }
  }

  /// The node stopped, the previews of others with it (their connections
  /// gone); started anew, with the codes of the shares remade, if books are
  /// still shared and sharing is on. Not while receiving.
  async fn restart(&self, inner: &mut Inner) -> Result<()> {
    inner.pending.clear();
    inner.stale = false;
    if let Some(old) = inner.node.take() {
      old.shutdown().await;
    }
    inner.offers.clear();
    inner.shares.prune(now());
    if !inner.config.enabled
      || (inner.shares.list.is_empty()
        && !inner.config.listen
        && inner.circles.is_empty())
    {
      return Ok(());
    }
    let node = self.node(inner).await?;
    let addr = node.addr().await;
    for share in inner.shares.list.iter_mut() {
      if let Ok(root) = iroh_blobs::Hash::from_str(&share.root) {
        let ticket =
          BlobTicket::new(addr.clone(), root, iroh_blobs::BlobFormat::HashSeq);
        share.ticket = format!("{TICKET_PREFIX}{}", ticket.encode_string());
      }
    }
    save_shares(&inner.shares);
    Ok(())
  }
}

impl P2p {
  /// A transfer ended: the new network settings applied now, if they
  /// waited for the last one.
  async fn received(&self, inner: &mut Inner) {
    if inner.stale
      && inner.receiving.is_empty()
      && let Err(e) = self.restart(inner).await
    {
      crate::storage::log_error(format!("Error on [p2p restart]: {e}"));
    }
  }
}

fn save_shares(shares: &Shares) {
  if let Ok(dir) = p2p_dir() {
    let _ = std::fs::create_dir_all(&dir);
    if let Err(e) = shares.save(&dir.join("shares.json")) {
      crate::storage::log_error(format!("Error on [p2p save shares]: {e}"));
    }
  }
}

/// a new id, of the time and a counter
fn new_id() -> String {
  use std::sync::atomic::{AtomicU32, Ordering};
  static COUNT: AtomicU32 = AtomicU32::new(0);
  let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default();
  format!("{nanos:x}{:x}", COUNT.fetch_add(1, Ordering::Relaxed))
}

fn is_id(id: &str) -> bool {
  !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn parse_ticket(text: &str) -> Result<BlobTicket> {
  let text = text.trim();
  // the prefix in any case, as the frontend finds it
  let text = match text.get(..TICKET_PREFIX.len()) {
    Some(p) if p.eq_ignore_ascii_case(TICKET_PREFIX) => &text[TICKET_PREFIX.len()..],
    _ => text,
  };
  BlobTicket::from_str(text)
    .map_err(|_| "This is not a share code of mdSilo".to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
  pub enabled: bool,
  pub running: bool,
  pub node_id: Option<String>,
}

#[tauri::command]
pub async fn p2p_status(p2p: State<'_, P2p>) -> Result<Status> {
  let inner = p2p.0.lock().await;
  Ok(Status {
    enabled: inner.config.enabled,
    running: inner.node.is_some(),
    node_id: inner.node.as_ref().map(|n| n.id()),
  })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigInfo {
  pub config: Config,
  /// this device as a node: what others see of it
  pub node_id: String,
  /// the network settings wait for the transfers going on to end
  pub waiting: bool,
}

fn node_id() -> Result<String> {
  let key = identity::load_or_create(&p2p_dir()?.join("secret.key"))
    .map_err(|e| e.to_string())?;
  Ok(key.public().to_string())
}

fn info_of(inner: &Inner) -> Result<ConfigInfo> {
  Ok(ConfigInfo {
    config: inner.config.clone(),
    node_id: node_id()?,
    waiting: inner.stale,
  })
}

#[tauri::command]
pub async fn p2p_config(p2p: State<'_, P2p>) -> Result<ConfigInfo> {
  let inner = p2p.0.lock().await;
  info_of(&inner)
}

/// The settings saved; the node started anew if how it finds others
/// changed (after the transfers going on), stopped if sharing is off.
#[tauri::command]
pub async fn p2p_set_config(
  p2p: State<'_, P2p>,
  config: Config,
) -> Result<ConfigInfo> {
  let config = config.checked()?;
  let mut inner = p2p.0.lock().await;
  config
    .save(&p2p_dir()?.join("config.json"))
    .map_err(|e| e.to_string())?;
  let old = std::mem::replace(&mut inner.config, config);
  if !inner.config.enabled {
    for task in inner.receiving.drain().filter_map(|(_, t)| t) {
      task.abort();
    }
    inner.pending.clear();
    inner.offers.clear();
    inner.stale = false;
    if let Some(node) = inner.node.take() {
      node.shutdown().await;
    }
  } else if !old.enabled || old.net_differs(&inner.config) {
    if inner.receiving.is_empty() {
      p2p.restart(&mut inner).await?;
    } else {
      inner.stale = true;
    }
  } else if inner.config.listen && inner.node.is_none() {
    // taking books sent: on now
    p2p.node(&mut inner).await?;
  }
  if let Some(node) = inner.node.clone() {
    node.set_hello(inner.hello());
    // the name told in the circles too, synced to their members
    if old.display_name != inner.config.display_name && !inner.circles.is_empty() {
      inner.circles.refresh_profiles(&inner.profile(node.id()));
      let this = p2p.inner().clone();
      tauri::async_runtime::spawn(async move {
        this.sync_circles(None).await;
      });
    }
  }
  info_of(&inner)
}

/// A new identity for this device: every share stopped (their codes name
/// the old one), the node started anew if needed later.
#[tauri::command]
pub async fn p2p_reset_identity(p2p: State<'_, P2p>) -> Result<ConfigInfo> {
  let mut inner = p2p.0.lock().await;
  if !inner.receiving.is_empty() {
    return Err("Wait for the transfers to end".into());
  }
  let ids: Vec<String> = inner.shares.list.drain(..).map(|s| s.id).collect();
  if let Some(node) = inner.node.clone() {
    for id in &ids {
      let _ = node.remove_share(id).await;
    }
  }
  save_shares(&inner.shares);
  inner.pending.clear();
  inner.offers.clear();
  if let Some(node) = inner.node.take() {
    node.shutdown().await;
  }
  let path = p2p_dir()?.join("secret.key");
  if path.exists() {
    std::fs::remove_file(&path).map_err(|e| e.to_string())?;
  }
  // in a circle too: its members told the new node id, and served by it
  if inner.config.enabled && (inner.config.listen || !inner.circles.is_empty()) {
    p2p.node(&mut inner).await?;
  }
  info_of(&inner)
}

/// A book to share, as the library knows it
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareItem {
  pub path: String,
  pub title: Option<String>,
  #[serde(default)]
  pub authors: Vec<String>,
  /// its annotations file, to share with it
  #[serde(default)]
  pub annotations: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareInfo {
  pub id: String,
  /// sent to this device (its name or id)
  pub to: Option<String>,
  pub ticket: String,
  pub titles: Vec<String>,
  pub created_at: i64,
  pub expires_at: Option<i64>,
  /// got by at most so many devices; none: by any who has the code
  pub max_downloads: Option<u32>,
  /// the devices that got it so far
  pub downloads: usize,
}

impl From<&Share> for ShareInfo {
  fn from(s: &Share) -> Self {
    Self {
      id: s.id.clone(),
      to: s.to.clone(),
      ticket: s.ticket.clone(),
      titles: s.titles.clone(),
      created_at: s.created_at,
      expires_at: s.expires_at,
      max_downloads: s.max_downloads,
      downloads: s.downloaded_by.len(),
    }
  }
}

/// at most so many devices may be set to get a share
pub const MAX_DOWNLOADS: u32 = 100;

/// The manifest of the books and their names in the share, unique.
fn manifest_of(
  items: &[ShareItem],
  from: Option<String>,
) -> Result<(Manifest, Vec<(String, PathBuf)>)> {
  if items.is_empty() || items.len() > manifest::MAX_ITEMS {
    return Err("No book to share".into());
  }
  let mut files: Vec<(String, PathBuf)> = Vec::new();
  let mut entries = Vec::new();
  for item in items {
    let path = PathBuf::from(&item.path);
    let meta =
      std::fs::metadata(&path).map_err(|e| format!("{}: {e}", item.path))?;
    let base = path
      .file_name()
      .and_then(|n| n.to_str())
      .unwrap_or_default();
    let name = manifest::safe_file_name(base).filter(|n| manifest::is_book_name(n));
    let Some(name) = name.filter(|_| meta.is_file()) else {
      return Err(format!("Not a book: {}", item.path));
    };
    if meta.len() > manifest::MAX_BOOK_BYTES {
      return Err(format!("Too big to share: {}", item.path));
    }
    if drm::is_protected(&path) {
      return Err(format!("{base} is protected by DRM: it cannot be shared"));
    }
    let name = unique_name(&files, &name);
    let format = name
      .rsplit_once('.')
      .map(|(_, ext)| ext.to_ascii_lowercase());
    entries.push(Item {
      kind: ItemKind::Book,
      name: name.clone(),
      size: meta.len(),
      title: item.title.clone().filter(|t| !t.trim().is_empty()),
      authors: item.authors.clone(),
      format,
      book_hash: crate::books::partial_md5_file(&path).ok(),
      for_name: None,
    });
    files.push((name.clone(), path));
    // its annotations, if any: `<book>.md` beside it, no other file
    if let Some(notes) = item.annotations.as_deref() {
      if notes != format!("{}.md", item.path) {
        return Err(format!("Not the annotations of {}", item.path));
      }
      let notes = PathBuf::from(notes);
      let size = std::fs::metadata(&notes)
        .ok()
        .filter(|m| m.is_file() && m.len() <= manifest::MAX_ANNOTATIONS_BYTES)
        .map(|m| m.len());
      if let Some(size) = size {
        let notes_name = format!("{name}.md");
        entries.push(Item {
          kind: ItemKind::Annotations,
          name: notes_name.clone(),
          size,
          title: None,
          authors: vec![],
          format: None,
          book_hash: None,
          for_name: Some(name),
        });
        files.push((notes_name, notes));
      }
    }
  }
  // each book with its annotations: two files, the receiver's limit too
  if entries.len() > manifest::MAX_ITEMS {
    return Err(format!(
      "Too many files to share at once: at most {} books and annotations",
      manifest::MAX_ITEMS
    ));
  }
  let manifest = Manifest {
    version: manifest::MANIFEST_VERSION,
    from: Sender {
      name: from.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()),
    },
    created_at: chrono::Utc::now().to_rfc3339(),
    items: entries,
  };
  Ok((manifest, files))
}

fn unique_name(files: &[(String, PathBuf)], name: &str) -> String {
  let taken = |n: &str| files.iter().any(|(f, _)| f == n);
  if !taken(name) {
    return name.to_string();
  }
  let (stem, ext) = name
    .rsplit_once('.')
    .map(|(s, e)| (s, format!(".{e}")))
    .unwrap_or((name, String::new()));
  (1..)
    .map(|i| format!("{stem}-{i}{ext}"))
    .find(|n| !taken(n))
    .unwrap_or_else(|| name.to_string())
}

/// Share books: their ticket, to give whom to get them.
/// `expires_in`: seconds; 0 until stopped; none as set (a day by default).
/// `from_name`: none as set.
/// `max_downloads`: got by at most so many devices (1 to 100); none or 0:
/// by any who has the code.
#[tauri::command]
pub async fn share_create(
  p2p: State<'_, P2p>,
  items: Vec<ShareItem>,
  from_name: Option<String>,
  expires_in: Option<i64>,
  max_downloads: Option<u32>,
) -> Result<ShareInfo> {
  let max = max_downloads.filter(|m| *m > 0);
  if max.is_some_and(|m| m > MAX_DOWNLOADS) {
    return Err(format!("At most {MAX_DOWNLOADS} devices"));
  }
  Ok(
    p2p
      .share(items, from_name, expires_in, None, max, None)
      .await?
      .0,
  )
}

impl P2p {
  /// A share made: its info, and the offer telling it to a device.
  async fn share(
    &self,
    items: Vec<ShareItem>,
    from_name: Option<String>,
    expires_in: Option<i64>,
    to: Option<String>,
    max_downloads: Option<u32>,
    for_node: Option<String>,
  ) -> Result<(ShareInfo, Offer)> {
    // the lock held only to get the node: books are big to read and hash
    let (name, default_expiry, node, _busy) = {
      let mut inner = self.0.lock().await;
      let node = self.node(&mut inner).await?;
      let c = &inner.config;
      (
        from_name.unwrap_or_else(|| c.display_name.clone()),
        c.default_expiry,
        node,
        inner.hold(),
      )
    };
    // blocking: the files read (DRM, the library's id), off the async threads
    let (manifest, files) =
      tauri::async_runtime::spawn_blocking(move || manifest_of(&items, Some(name)))
        .await
        .map_err(|e| e.to_string())??;
    let bytes = serde_json::to_vec(&manifest).map_err(|e| e.to_string())?;
    let titles: Vec<String> = manifest
      .items
      .iter()
      .filter(|i| i.kind == ItemKind::Book)
      .map(|i| i.title.clone().unwrap_or_else(|| i.name.clone()))
      .collect();
    let id = new_id();
    let (root, hashes) = node.add_share(&id, bytes, &files).await?;
    let ticket =
      format!("{TICKET_PREFIX}{}", node.ticket(root).await.encode_string());
    let mut inner = self.0.lock().await;
    // restarted meanwhile (settings changed): the code names the old node;
    // its content, not in the list, left to the gc at the next start
    if !inner.same_node(&node) {
      return Err("Sharing was restarted: try again".into());
    }
    let created_at = now();
    let share = Share {
      id,
      root: root.to_hex().to_string(),
      blobs: hashes.iter().map(|h| h.to_hex().to_string()).collect(),
      titles: titles.clone(),
      ticket: ticket.clone(),
      created_at,
      expires_at: match expires_in.unwrap_or(default_expiry) {
        0 => None,
        secs => Some(created_at + secs.max(60)),
      },
      to,
      max_downloads,
      for_node,
      downloaded_by: vec![],
    };
    let info = ShareInfo::from(&share);
    inner.shares.list.push(share);
    node.set_allow(inner.allow());
    save_shares(&inner.shares);
    let offer = Offer {
      ticket,
      from_name: manifest.from.name.clone(),
      titles,
      size: manifest.items.iter().map(|i| i.size).sum(),
    };
    Ok((info, offer))
  }
}

#[tauri::command]
pub async fn share_list(p2p: State<'_, P2p>) -> Result<Vec<ShareInfo>> {
  let inner = p2p.0.lock().await;
  let now = now();
  Ok(
    inner
      .shares
      .list
      .iter()
      .filter(|s| s.is_active(now))
      .map(ShareInfo::from)
      .collect(),
  )
}

/// Stop sharing: the ticket gets nothing any more.
#[tauri::command]
pub async fn share_revoke(p2p: State<'_, P2p>, id: String) -> Result<()> {
  p2p.stop(&id).await;
  Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
  pub id: String,
  pub manifest: Manifest,
  /// the node id of the sender
  pub peer: String,
  pub path: PathKind,
}

/// What a ticket shares, asked of its sender; the books not got yet.
#[tauri::command]
pub async fn receive_preview(
  p2p: State<'_, P2p>,
  ticket: String,
) -> Result<Preview> {
  let ticket = parse_ticket(&ticket)?;
  let (node, _busy) = {
    let mut inner = p2p.0.lock().await;
    let node = p2p.node(&mut inner).await?;
    (node, inner.hold())
  };
  if ticket.addr().id.to_string() == node.id() {
    return Err("This share is of this device".into());
  }
  // not holding the lock: the sender may be slow to answer
  let pending = node.preview(&ticket).await?;
  let mut inner = p2p.0.lock().await;
  // restarted meanwhile (settings changed): its connection is gone
  if !inner.same_node(&node) {
    return Err("Sharing was restarted: try again".into());
  }
  let id = new_id();
  let preview = Preview {
    id: id.clone(),
    manifest: pending.manifest.clone(),
    peer: pending.peer.clone(),
    path: pending.path,
  };
  inner.pending.insert(id, Arc::new(pending));
  Ok(preview)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
  id: String,
  done: u64,
  total: u64,
  path: PathKind,
}

/// Get the books previewed into the inbox, telling the progress by
/// `p2p://progress`; the files there, to import, then `receive_clear`.
/// Through a relay, unless `relay_ok`, it stops with the error `p2p:relay`,
/// the preview kept to try again.
/// `items`: the names of the manifest's items to get; none: all.
#[tauri::command]
pub async fn receive_start(
  app: AppHandle,
  p2p: State<'_, P2p>,
  id: String,
  relay_ok: Option<bool>,
  items: Option<Vec<String>>,
) -> Result<Vec<Received>> {
  if !is_id(&id) {
    return Err("No such share".into());
  }
  let inbox = p2p_dir()?.join("inbox").join(&id);
  let (node, pending) = {
    let mut inner = p2p.0.lock().await;
    if inner.receiving.contains_key(&id) {
      return Err("This share is being received already".into());
    }
    let pending = inner.pending.get(&id).cloned().ok_or("No such share")?;
    let node = inner.node.clone().ok_or("Sharing has stopped")?;
    inner.receiving.insert(id.clone(), None);
    (node, pending)
  };
  let total: u64 = pending
    .manifest
    .items
    .iter()
    .filter(|i| items.as_ref().is_none_or(|names| names.contains(&i.name)))
    .map(|i| i.size)
    .sum();
  let task_id = id.clone();
  let task = tauri::async_runtime::spawn(async move {
    let mut last = std::time::Instant::now();
    let relay_ok = relay_ok.unwrap_or(false);
    node
      .receive(
        &pending,
        &inbox,
        relay_ok,
        items.as_deref(),
        |done, path| {
          if last.elapsed() >= Duration::from_millis(200) {
            last = std::time::Instant::now();
            let id = task_id.clone();
            let _ = app.emit(
              PROGRESS_EVENT,
              Progress {
                id,
                done,
                total,
                path,
              },
            );
          }
        },
      )
      .await
  });
  p2p.hold_task(&id, task.inner().abort_handle()).await;
  let res = task.await;
  let mut inner = p2p.0.lock().await;
  inner.receiving.remove(&id);
  let res = res.unwrap_or_else(|_| Err("Canceled".into()));
  if !matches!(&res, Err(e) if e == node::RELAY_STOP) {
    inner.pending.remove(&id);
  }
  p2p.received(&mut inner).await;
  res
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferEvent {
  id: String,
  /// the node id of the sender
  from: String,
  from_name: Option<String>,
  /// a device of one's own: taken without asking
  mine: bool,
  titles: Vec<String>,
  size: u64,
  ticket: String,
}

/// Answer an offer told by `p2p://offer`: accepted, its ticket is then
/// previewed and received as any.
#[tauri::command]
pub async fn offer_answer(
  p2p: State<'_, P2p>,
  id: String,
  accept: bool,
) -> Result<()> {
  let reply = p2p.0.lock().await.offers.remove(&id);
  let reply = reply.ok_or("The offer has expired")?;
  let answer = if accept {
    Answer::yes()
  } else {
    Answer::no("declined")
  };
  reply
    .send(answer)
    .map_err(|_| "The offer has expired".to_string())
}

/// A device of mdSilo nearby, by mDNS
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NearbyDevice {
  pub id: String,
  pub name: Option<String>,
  /// it takes books sent
  pub accepting: bool,
  /// one of one's own devices
  pub mine: bool,
}

/// The devices of mdSilo in the local network, the node started to find
/// them (and be found).
#[tauri::command]
pub async fn p2p_nearby(p2p: State<'_, P2p>) -> Result<Vec<NearbyDevice>> {
  let (node, config, _busy) = {
    let mut inner = p2p.0.lock().await;
    let node = p2p.node(&mut inner).await?;
    (node, inner.config.clone(), inner.hold())
  };
  Ok(
    node
      .nearby()
      .await
      .into_iter()
      .map(|(id, hello)| NearbyDevice {
        mine: config.is_mine(&id),
        id,
        name: hello.name,
        accepting: hello.accepting,
      })
      .collect(),
  )
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sent {
  pub accepted: bool,
  /// declined: why, e.g. `declined`, `off`, `busy`, `timeout`
  pub reason: Option<String>,
}

/// Send books to a device, by its node id: shared for an hour, offered to
/// it; waits for its answer (up to two minutes). Not accepted, the share
/// is stopped.
#[tauri::command]
pub async fn send_books(
  p2p: State<'_, P2p>,
  items: Vec<ShareItem>,
  to: String,
  to_name: Option<String>,
  id: Option<String>,
) -> Result<Sent> {
  let peer = iroh::EndpointId::from_str(to.trim())
    .map_err(|_| "Not a node id".to_string())?;
  let label = to_name.filter(|n| !n.trim().is_empty()).unwrap_or(to);
  // to cancel by `send_cancel`, if given
  let id = id.filter(|i| is_id(i)).unwrap_or_else(new_id);
  {
    let mut inner = p2p.0.lock().await;
    if inner.sending.contains_key(&id) {
      return Err("These books are being sent already".into());
    }
    inner.sending.insert(id.clone(), None);
  }
  let sent = send(&p2p, items, peer, label, &id).await;
  p2p.0.lock().await.sending.remove(&id);
  sent
}

async fn send(
  p2p: &P2p,
  items: Vec<ShareItem>,
  peer: iroh::EndpointId,
  label: String,
  id: &str,
) -> Result<Sent> {
  let (info, offer) = p2p
    // for that device only: got once, by it alone
    .share(
      items,
      None,
      Some(SENT_EXPIRES_IN),
      Some(label),
      Some(1),
      Some(peer.to_string()),
    )
    .await?;
  let node = {
    let inner = p2p.0.lock().await;
    let node = inner.node.clone();
    // canceled while the share was being made
    if !inner.sending.contains_key(id) {
      drop(inner);
      p2p.stop(&info.id).await;
      return Err("Canceled".into());
    }
    node
  };
  let Some(node) = node else {
    p2p.stop(&info.id).await;
    return Err("Sharing has stopped".into());
  };
  if peer == node.endpoint_id() {
    p2p.stop(&info.id).await;
    return Err("This is this device".into());
  }
  let task = tauri::async_runtime::spawn(async move {
    node.offer(iroh::EndpointAddr::new(peer), offer).await
  });
  match p2p.0.lock().await.sending.get_mut(id) {
    Some(entry) => *entry = Some(task.inner().abort_handle()),
    // canceled just now
    None => task.abort(),
  }
  let answer = task.await.unwrap_or_else(|_| Err("Canceled".into()));
  match answer {
    Ok(a) if a.accepted => Ok(Sent {
      accepted: true,
      reason: None,
    }),
    Ok(a) => {
      p2p.stop(&info.id).await;
      Ok(Sent {
        accepted: false,
        reason: a.reason,
      })
    }
    Err(e) => {
      p2p.stop(&info.id).await;
      Err(e)
    }
  }
}

/// Stop sending books to a device, by the id given to `send_books`: not
/// offered any more, the share stopped (accepted later, nothing comes).
#[tauri::command]
pub async fn send_cancel(p2p: State<'_, P2p>, id: String) -> Result<()> {
  if let Some(Some(task)) = p2p.0.lock().await.sending.remove(&id) {
    task.abort();
  }
  Ok(())
}

impl P2p {
  async fn stop(&self, id: &str) {
    let mut inner = self.0.lock().await;
    if inner.shares.remove(id).is_none() {
      return;
    }
    if let Some(node) = inner.node.clone() {
      node.set_allow(inner.allow());
      let _ = node.remove_share(id).await;
    }
    save_shares(&inner.shares);
  }
}

/// The least width of a QR code with the logo, in modules: of version 3
const MIN_LOGO_WIDTH: usize = 29;

/// A QR code of the text, e.g. a share code: SVG.
#[tauri::command]
pub fn p2p_qr(text: String) -> Result<String> {
  use qrcode::{EcLevel, QrCode};
  // the logo in the middle hides under 3% of the code: Q recovers it, with
  // fewer and larger modules than H. A code too long for that is plain, on the
  // lowest level; one too small too, the logo would hide too much of its data
  let (code, logo) =
    match QrCode::with_error_correction_level(text.as_bytes(), EcLevel::Q) {
      Ok(code) => {
        let logo = code.width() >= MIN_LOGO_WIDTH;
        (code, logo)
      }
      Err(_) => (
        QrCode::with_error_correction_level(text.as_bytes(), EcLevel::L)
          .map_err(|e| e.to_string())?,
        false,
      ),
    };
  let svg = code
    .render::<qrcode::render::svg::Color>()
    .min_dimensions(240, 240)
    .quiet_zone(true)
    .build();
  Ok(if logo { with_logo(&svg) } else { svg })
}

/// The logo of mdSilo on a white tile, in the middle of a QR code in SVG.
fn with_logo(svg: &str) -> String {
  const LOGO: &str = include_str!("../../../src/asset/logo.svg");
  // the logo's own content, in a nested svg placed by percent of the QR code
  let inner = LOGO
    .find('>')
    .and_then(|start| LOGO.rfind("</svg>").map(|end| &LOGO[start + 1..end]));
  let (Some(inner), Some(end)) = (inner, svg.rfind("</svg>")) else {
    return svg.to_string();
  };
  // the tile fits the drawing, narrower than the logo's own canvas, with 1%
  // around it: under 3% of the QR code hidden. The modules are drawn without
  // antialiasing, which the logo would inherit
  format!(
    "{}<g shape-rendering=\"auto\"><rect x=\"43.25%\" y=\"40.75%\" width=\"13.5%\" height=\"18.5%\" rx=\"1.5%\" fill=\"#fff\"/>\
     <svg x=\"40%\" y=\"40%\" width=\"20%\" height=\"20%\" viewBox=\"0 0 512 512\">{inner}</svg></g>{}",
    &svg[..end],
    &svg[end..]
  )
}

/// Stop getting a share, or forget its preview.
#[tauri::command]
pub async fn receive_cancel(p2p: State<'_, P2p>, id: String) -> Result<()> {
  let mut inner = p2p.0.lock().await;
  if let Some(Some(task)) = inner.receiving.remove(&id) {
    task.abort();
  }
  inner.pending.remove(&id);
  drop(inner);
  receive_clear(id).await
}

/// The books received forgotten, once imported.
#[tauri::command]
pub async fn receive_clear(id: String) -> Result<()> {
  if !is_id(&id) {
    return Ok(());
  }
  let dir = p2p_dir()?.join("inbox").join(&id);
  if dir.exists() {
    std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
  }
  Ok(())
}

/// The inbox: what a crash may have left there
pub fn clear_inbox() {
  if let Ok(dir) = p2p_dir() {
    let inbox: &Path = &dir.join("inbox");
    if inbox.exists() {
      let _ = std::fs::remove_dir_all(inbox);
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn parses_tickets_with_or_without_prefix() {
    assert!(parse_ticket("hello").is_err());
    assert!(parse_ticket("mdsilo:blobxyz").is_err());
    let addr = iroh::EndpointAddr::new(iroh::SecretKey::generate().public());
    let ticket = BlobTicket::new(
      addr,
      iroh_blobs::Hash::new(b"x"),
      iroh_blobs::BlobFormat::HashSeq,
    );
    let text = ticket.encode_string();
    assert_eq!(parse_ticket(&text).unwrap().hash(), ticket.hash());
    assert_eq!(
      parse_ticket(&format!("  {TICKET_PREFIX}{text}\n"))
        .unwrap()
        .hash(),
      ticket.hash()
    );
    assert_eq!(
      parse_ticket(&format!("MDSILO:{text}")).unwrap().hash(),
      ticket.hash()
    );
  }

  #[test]
  fn makes_qr_codes_on_white() {
    let svg = p2p_qr(format!("mdsilo:blob{}", "a".repeat(200))).unwrap();
    assert!(svg.contains("<svg"));
    // light by itself, on any theme: scanned
    assert!(svg.contains("fill=\"#fff\""));
    // the logo in the middle
    assert!(svg.contains("#34A853"));
    assert!(svg.trim_end().ends_with("</svg>"));
    // its curves are smooth, unlike the modules
    assert!(svg.contains("<g shape-rendering=\"auto\"><rect"));
    // too small to hide a part of it: plain
    let short = p2p_qr("mdsilo".into()).unwrap();
    assert!(short.contains("<svg") && !short.contains("#34A853"));
    // too long for a level that recovers what the logo hides: plain
    let long = p2p_qr("x".repeat(2000)).unwrap();
    assert!(!long.contains("#34A853"));
  }

  #[test]
  fn tells_ids() {
    assert!(is_id(&new_id()));
    assert_ne!(new_id(), new_id());
    assert!(!is_id("../x"));
    assert!(!is_id(""));
  }

  #[test]
  fn makes_the_manifest_of_books() {
    let dir = std::env::temp_dir()
      .join(format!("mdsilo-p2p-manifest-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("x")).unwrap();
    let a = dir.join("a.epub");
    let b = dir.join("x").join("a.epub");
    std::fs::write(&a, b"one").unwrap();
    std::fs::write(&b, b"two!").unwrap();
    let item = |p: &Path| ShareItem {
      path: p.to_string_lossy().into(),
      title: Some("T".into()),
      authors: vec![],
      annotations: None,
    };
    let (m, files) =
      manifest_of(&[item(&a), item(&b)], Some(" Bo ".into())).unwrap();
    assert_eq!(m.from.name.as_deref(), Some("Bo"));
    assert_eq!(
      files.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(),
      ["a.epub", "a-1.epub"]
    );
    assert_eq!(m.items[1].size, 4);
    assert_eq!(m.items[0].format.as_deref(), Some("epub"));
    assert!(m.items[0].book_hash.is_some());
    let txt = dir.join("n.txt");
    std::fs::write(&txt, b"x").unwrap();
    assert!(manifest_of(&[item(&txt)], None).is_err());
    assert!(manifest_of(&[item(&dir.join("missing.epub"))], None).is_err());
    assert!(manifest_of(&[], None).is_err());
    // with its annotations, if there
    let notes = dir.join("a.epub.md");
    std::fs::write(&notes, b"# notes").unwrap();
    let with = |p: &Path, n: &Path| ShareItem {
      annotations: Some(n.to_string_lossy().into()),
      ..item(p)
    };
    let (m, files) = manifest_of(&[with(&a, &notes)], None).unwrap();
    assert_eq!(m.items.len(), 2);
    assert_eq!(m.items[1].kind, ItemKind::Annotations);
    assert_eq!(m.items[1].name, "a.epub.md");
    assert_eq!(m.items[1].for_name.as_deref(), Some("a.epub"));
    assert_eq!(files[1].1, notes);
    let gone = dir.join("x").join("a.epub.md");
    let (m, _) = manifest_of(&[with(&b, &gone)], None).unwrap();
    assert_eq!(m.items.len(), 1);
    // any other file as its annotations: refused
    assert!(manifest_of(&[with(&a, &txt)], None).is_err());
    assert!(manifest_of(&[with(&b, &notes)], None).is_err());
    // 33 books with their annotations: 66 files, more than a share holds
    let many: Vec<ShareItem> = (0..33).map(|_| with(&a, &notes)).collect();
    assert!(manifest_of(&many, None).unwrap_err().contains("Too many"));
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
