//! A node: an iroh endpoint serving the blob store, and the store, kept in
//! `<data dir>/p2p/blobs`. It serves only the hashes of the shares (see
//! `Allow`), and gets the shares of others. No Tauri in here, for the tests.

use super::circle::{self, CircleProtocol, CircleStore};
use super::manifest::{self, MANIFEST_NAME, Manifest};
use super::offer::{self, Answer, Hello, Incoming, Offer, OfferProtocol, Request};
use super::shares::{Allow, Verdict};
use iroh::address_lookup::MemoryLookup;
use iroh::endpoint::{Connection, presets};
use iroh::protocol::Router;
use iroh::{
  Endpoint, EndpointAddr, EndpointId, RelayMode, SecretKey, TransportAddr,
};
use iroh_blobs::api::TempTag;
use iroh_blobs::api::blobs::{AddPathOptions, ImportMode};
use iroh_blobs::api::downloader::{
  DownloadOptions, DownloadProgressItem, Downloader, SplitStrategy,
};
use iroh_blobs::api::proto::BlobStatus;
use iroh_blobs::api::remote::GetProgressItem;
use iroh_blobs::format::collection::Collection;
use iroh_blobs::protocol::{ChunkRanges, ChunkRangesSeq, GetRequest};
use iroh_blobs::provider::events::{
  AbortReason, EventMask, EventSender, ProviderMessage, RequestMode,
};
use iroh_blobs::store::GcConfig;
use iroh_blobs::store::fs::FsStore;
use iroh_blobs::store::fs::options::Options;
use iroh_blobs::ticket::BlobTicket;
use iroh_blobs::{BlobFormat, BlobsProtocol, Hash, HashAndFormat};
use iroh_mdns_address_lookup::{DiscoveryEvent, MdnsAddressLookup};
use n0_future::StreamExt;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use tokio::task::AbortHandle;

pub type Result<T> = std::result::Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
  e.to_string()
}

/// untagged blobs (received, exported, or of a share stopped) go
const GC_INTERVAL: Duration = Duration::from_secs(60);
/// waited for the home relay before telling our address
const ONLINE_TIMEOUT: Duration = Duration::from_secs(8);
/// waited for the local addresses, with no relay
const ADDRS_TIMEOUT: Duration = Duration::from_secs(3);
/// waited for a direct path before telling how a peer is reached
const DIRECT_WAIT: Duration = Duration::from_secs(5);
/// the error of a transfer stopped as it went through a relay
pub const RELAY_STOP: &str = "p2p:relay";
/// the error of a book bigger than all its holders tell: the same from any
pub const TOO_BIG: &str = "The book is bigger than its entry tells";
const SHARE_TAG: &str = "share/";
/// the books published in a circle: `circle/<circle id>/<hash>`
const CIRCLE_TAG: &str = "circle/";
/// the mDNS service of mdSilo's nodes: only they are found nearby
const MDNS_SERVICE: &str = "mdsilo1";
/// a hello of a device nearby, kept so long
const HELLO_KEPT: Duration = Duration::from_secs(30);
/// waited for a device to say hello
const HELLO_WAIT: Duration = Duration::from_secs(4);
/// waited to reach a device to send it books
const CONNECT_WAIT: Duration = Duration::from_secs(20);
/// waited to reach a member to sync with
const SYNC_CONNECT_WAIT: Duration = Duration::from_secs(8);
/// waited for a probe's sync, past which the member is online and the sync
/// goes on alone
const PROBE_SYNC_WAIT: Duration = Duration::from_secs(2);
/// waited for the manifest of a share, once connected
const PREVIEW_WAIT: Duration = Duration::from_secs(30);
/// a preview got, at most: the hash seq, the names (meta), the manifest
const MAX_PREVIEW_BYTES: u64 = manifest::MAX_MANIFEST_BYTES as u64 + (256 << 10);

/// How the peer is reached
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PathKind {
  /// directly, in the local network
  Lan,
  /// directly, over the internet
  Direct,
  /// through a relay server
  Relay,
  Unknown,
}

/// How a node finds others and is found, see config.rs
#[derive(Debug, Clone)]
pub struct Net {
  pub relay: RelayMode,
  /// n0's DNS: publish and resolve
  pub n0_dns: bool,
  /// the Mainline DHT: publish and resolve
  pub dht: bool,
  /// mDNS in the local network: found nearby, and finding
  pub mdns: bool,
  /// only local addresses in tickets, no port mapping
  pub lan_only: bool,
}

impl Net {
  /// no lookup, no relay: addresses given, for the tests
  #[cfg(test)]
  pub fn local() -> Self {
    Self {
      relay: RelayMode::Disabled,
      n0_dns: false,
      dht: false,
      mdns: false,
      lan_only: false,
    }
  }

  fn builder(&self, key: SecretKey) -> iroh::endpoint::Builder {
    use iroh::address_lookup::{DnsAddressLookup, PkarrPublisher, PkarrResolver};
    let mut b = Endpoint::builder(presets::Minimal)
      .relay_mode(self.relay.clone())
      .secret_key(key);
    if self.n0_dns {
      b = b
        .address_lookup(PkarrPublisher::n0_dns())
        .address_lookup(PkarrResolver::n0_dns())
        .address_lookup(DnsAddressLookup::n0_dns());
    }
    if self.dht {
      b =
        b.address_lookup(iroh_mainline_address_lookup::DhtAddressLookup::builder());
    }
    if self.lan_only {
      b = b.portmapper_config(iroh::endpoint::PortmapperConfig::Disabled);
    }
    b
  }
}

/// A share of another node, its manifest got, the rest not yet.
pub struct Pending {
  conn: Connection,
  /// where the sender is: reached again if the connection is gone, e.g.
  /// idle while its user thought about a relay
  addr: EndpointAddr,
  root: Hash,
  pub manifest: Manifest,
  /// its files but the manifest, by name, in the collection's order
  files: Vec<(String, Hash)>,
  pub peer: String,
  pub path: PathKind,
  /// the share kept from the gc until received
  _tag: TempTag,
}

/// A book received, in the inbox
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Received {
  pub kind: manifest::ItemKind,
  pub name: String,
  pub path: PathBuf,
  pub size: u64,
  /// of annotations: the name of their book, as received; none if their
  /// book was not got (e.g. in the library already)
  pub for_name: Option<String>,
  /// of annotations: the name of their book in the manifest
  #[serde(skip_serializing_if = "Option::is_none")]
  pub book: Option<String>,
}

pub struct Node {
  router: Router,
  store: FsStore,
  allow: Arc<RwLock<Allow>>,
  relays: bool,
  lan_only: bool,
  hello: Arc<RwLock<Hello>>,
  /// the offers of others, until taken to be answered
  offers: Mutex<Option<mpsc::Receiver<Incoming>>>,
  /// the nodes of mdSilo found nearby, by mDNS
  nearby: Arc<Mutex<HashSet<EndpointId>>>,
  nearby_task: Option<AbortHandle>,
  /// their hellos, and when got
  hellos: Mutex<HashMap<EndpointId, (Hello, Instant)>>,
  /// the circles synced by others, told, once taken
  circle_changes: Mutex<Option<mpsc::UnboundedReceiver<String>>>,
  /// to tell the circles changed by a sync of this node's, done alone
  circle_changed: mpsc::UnboundedSender<String>,
  /// the addresses known of other nodes, e.g. from an invite
  memory: MemoryLookup,
  /// the devices counted as having got a share (share id, node id), once
  /// taken
  downloads: Mutex<Option<mpsc::UnboundedReceiver<(String, String)>>>,
  /// the nodes that synced a circle, by circle: served its books
  circle_members: Arc<Mutex<HashMap<String, HashSet<String>>>>,
}

impl Node {
  /// A node with no circle, for the tests
  #[cfg(test)]
  pub async fn start(blobs_dir: &Path, key: SecretKey, net: &Net) -> Result<Self> {
    let circles = Arc::new(CircleStore::open(&blobs_dir.join("circles")));
    Self::start_with(blobs_dir, key, net, circles).await
  }

  pub async fn start_with(
    blobs_dir: &Path,
    key: SecretKey,
    net: &Net,
    circles: Arc<CircleStore>,
  ) -> Result<Self> {
    std::fs::create_dir_all(blobs_dir).map_err(err)?;
    let mut options = Options::new(blobs_dir);
    options.gc = Some(GcConfig {
      interval: GC_INTERVAL,
      add_protected: None,
    });
    let store = FsStore::load_with_opts(blobs_dir.join("blobs.db"), options)
      .await
      .map_err(err)?;
    let endpoint = net.builder(key).bind().await.map_err(err)?;
    let nearby = Arc::new(Mutex::new(HashSet::new()));
    let nearby_task = if net.mdns {
      mdns_of(&endpoint, nearby.clone()).await
    } else {
      None
    };
    let memory = MemoryLookup::new();
    if let Ok(lookups) = endpoint.address_lookup() {
      lookups.add(memory.clone());
    }
    let allow = Arc::new(RwLock::new(Allow::default()));
    let circle_members = Arc::new(Mutex::new(HashMap::new()));
    let (counted, downloads) = mpsc::unbounded_channel();
    let blobs = BlobsProtocol::new(
      &store,
      Some(guard(
        allow.clone(),
        counted,
        circles.clone(),
        circle_members.clone(),
      )),
    );
    let hello = Arc::new(RwLock::new(Hello::default()));
    let (offers, rx) = OfferProtocol::new(hello.clone());
    let (circle_proto, circle_rx) =
      CircleProtocol::new(circles, circle_members.clone());
    let circle_changed = circle_proto.notifier();
    let router = Router::builder(endpoint)
      .accept(iroh_blobs::ALPN, blobs)
      .accept(offer::ALPN, offers)
      .accept(circle::ALPN, circle_proto)
      .spawn();
    Ok(Self {
      router,
      store,
      allow,
      relays: !matches!(net.relay, RelayMode::Disabled),
      lan_only: net.lan_only,
      hello,
      offers: Mutex::new(Some(rx)),
      nearby,
      nearby_task,
      hellos: Mutex::new(HashMap::new()),
      circle_changes: Mutex::new(Some(circle_rx)),
      circle_changed,
      memory,
      downloads: Mutex::new(Some(downloads)),
      circle_members,
    })
  }

  /// The nodes that synced a circle forgotten: it was left.
  pub fn forget_circle(&self, id: &str) {
    if let Ok(mut m) = self.circle_members.lock() {
      m.remove(id);
    }
  }

  fn endpoint(&self) -> &Endpoint {
    self.router.endpoint()
  }

  pub fn endpoint_id(&self) -> EndpointId {
    self.endpoint().id()
  }

  pub fn id(&self) -> String {
    self.endpoint().id().to_string()
  }

  /// What this node tells who says hello: its name, if it takes offers.
  pub fn set_hello(&self, hello: Hello) {
    if let Ok(mut current) = self.hello.write() {
      *current = hello;
    }
  }

  /// The devices counted as having got a share, told (share id, node id),
  /// once.
  pub fn take_downloads(&self) -> Option<mpsc::UnboundedReceiver<(String, String)>> {
    self.downloads.lock().ok()?.take()
  }

  /// The offers of others come in, once.
  pub fn take_offers(&self) -> Option<mpsc::Receiver<Incoming>> {
    self.offers.lock().ok()?.take()
  }

  /// The nodes of mdSilo nearby, with their hellos; those not answering
  /// left out.
  pub async fn nearby(&self) -> Vec<(String, Hello)> {
    let ids: Vec<EndpointId> = self
      .nearby
      .lock()
      .map(|n| n.iter().copied().collect())
      .unwrap_or_default();
    // the hellos of the devices gone, or too old, forgotten
    if let Ok(mut h) = self.hellos.lock() {
      h.retain(|id, (_, at)| ids.contains(id) && at.elapsed() < HELLO_KEPT);
    }
    let mut tasks = tokio::task::JoinSet::new();
    for id in ids {
      let cached = self
        .hellos
        .lock()
        .ok()
        .and_then(|h| h.get(&id).map(|(hello, _)| hello.clone()));
      if let Some(hello) = cached {
        // as it was got, not got anew: kept no longer than when got
        tasks.spawn(async move { (id, Some(hello), false) });
        continue;
      }
      let ep = self.endpoint().clone();
      tasks.spawn(async move {
        let to = EndpointAddr::new(id);
        let hello = tokio::time::timeout(HELLO_WAIT, hello_of(&ep, to))
          .await
          .ok()
          .and_then(|h| h.ok());
        (id, hello, true)
      });
    }
    let mut found = Vec::new();
    while let Some(Ok((id, hello, fresh))) = tasks.join_next().await {
      if let Some(hello) = hello {
        if fresh && let Ok(mut h) = self.hellos.lock() {
          h.insert(id, (hello.clone(), Instant::now()));
        }
        found.push((id.to_string(), hello));
      }
    }
    found.sort_by(|a, b| a.1.name.cmp(&b.1.name).then(a.0.cmp(&b.0)));
    found
  }

  /// Offer a share to a node, by its id: its answer, once its user has
  /// answered (or not, in time).
  pub async fn offer(&self, to: EndpointAddr, offer: Offer) -> Result<Answer> {
    let conn =
      tokio::time::timeout(CONNECT_WAIT, self.endpoint().connect(to, offer::ALPN))
        .await
        .map_err(|_| "The device cannot be reached".to_string())?
        .map_err(|e| format!("The device cannot be reached: {e}"))?;
    let wait = offer::ANSWER_WAIT + Duration::from_secs(10);
    tokio::time::timeout(wait, offer::ask(&conn, &Request::Offer(offer)))
      .await
      .map_err(|_| "No answer from the device".to_string())?
  }

  /// The circles synced by others, as they are, once.
  pub fn take_circle_changes(&self) -> Option<mpsc::UnboundedReceiver<String>> {
    self.circle_changes.lock().ok()?.take()
  }

  /// Sync a circle with a node: the catalogs got, how many.
  pub async fn sync_circle(
    &self,
    store: &CircleStore,
    id: &str,
    peer: EndpointAddr,
  ) -> Result<usize> {
    let conn = tokio::time::timeout(
      SYNC_CONNECT_WAIT,
      self.endpoint().connect(peer, circle::ALPN),
    )
    .await
    .map_err(|_| "The member cannot be reached".to_string())?
    .map_err(err)?;
    // reached: the catalogs given time, however many frames they take
    tokio::time::timeout(circle::SYNC_SESSION_WAIT, circle::sync(&conn, store, id))
      .await
      .map_err(|_| "The member is too slow to sync".to_string())?
  }

  /// The addresses of a node, known: reached by its id alone after.
  pub fn remember(&self, addr: &EndpointAddr) {
    if !addr.addrs.is_empty() {
      self.memory.add_endpoint_info(addr.clone());
    }
  }

  /// Sync a circle with a node, telling how it is reached: a probe of a
  /// holder before getting a book, which also tells it this node is a
  /// member.
  /// Reached within `wait`; the sync waited for a little, then left to go
  /// on (a large catalog) with the member told online, its changes told
  /// once done.
  pub async fn probe_circle(
    &self,
    store: &Arc<CircleStore>,
    id: &str,
    peer: EndpointAddr,
    wait: Duration,
  ) -> Result<PathKind> {
    let conn =
      tokio::time::timeout(wait, self.endpoint().connect(peer, circle::ALPN))
        .await
        .map_err(|_| "The member cannot be reached".to_string())?
        .map_err(err)?;
    let kind = path_kind(&conn);
    let (store, circle, changed) =
      (store.clone(), id.to_string(), self.circle_changed.clone());
    let sync_conn = conn.clone();
    let mut syncing = tokio::spawn(async move {
      let got = tokio::time::timeout(
        circle::SYNC_SESSION_WAIT,
        circle::sync(&sync_conn, &store, &circle),
      )
      .await
      .map_err(|_| "The member is too slow to sync".to_string())?;
      if let Ok(n) = &got
        && *n > 0
      {
        let _ = changed.send(circle);
      }
      got
    });
    if let Ok(done) = tokio::time::timeout(PROBE_SYNC_WAIT, &mut syncing).await {
      // not a member, say: told now
      done.map_err(err)??;
    }
    // a direct path found while syncing, else as connected
    Ok(match path_kind(&conn) {
      PathKind::Unknown => kind,
      later => later,
    })
  }

  /// A blob of the store kept for another circle too, e.g. when rebuilt.
  pub async fn tag_book(&self, circle_id: &str, hash: Hash) -> Result<()> {
    self
      .store
      .tags()
      .set(
        format!("{CIRCLE_TAG}{circle_id}/{hash}"),
        HashAndFormat::raw(hash),
      )
      .await
      .map_err(err)
  }

  /// A blob of a circle left to the gc: its tag removed.
  pub async fn untag_book(&self, circle_id: &str, hash: Hash) -> Result<()> {
    self
      .store
      .tags()
      .delete(format!("{CIRCLE_TAG}{circle_id}/{hash}"))
      .await
      .map_err(err)?;
    Ok(())
  }

  /// A cover (a small JPEG) put in the store for a circle, kept by its tag.
  pub async fn add_cover(&self, circle_id: &str, bytes: Vec<u8>) -> Result<Hash> {
    let tag = self.store.add_bytes(bytes).temp_tag().await.map_err(err)?;
    let hash = tag.hash();
    self
      .store
      .tags()
      .set(
        format!("{CIRCLE_TAG}{circle_id}/{hash}"),
        HashAndFormat::raw(hash),
      )
      .await
      .map_err(err)?;
    Ok(hash)
  }

  /// A small blob, e.g. a cover: from the store, else from a holder.
  pub async fn small_blob(
    &self,
    hash: Hash,
    peers: &[EndpointId],
    most: u64,
  ) -> Result<Vec<u8>> {
    if let Ok(BlobStatus::Complete { size }) = self.store.blobs().status(hash).await
      && size <= most
    {
      return self
        .store
        .blobs()
        .get_bytes(hash)
        .await
        .map(|b| b.to_vec())
        .map_err(err);
    }
    let _tag = self
      .store
      .tags()
      .temp_tag(HashAndFormat::raw(hash))
      .await
      .map_err(err)?;
    for peer in peers {
      let Ok(Ok(conn)) = tokio::time::timeout(
        HELLO_WAIT,
        self
          .endpoint()
          .connect(EndpointAddr::new(*peer), iroh_blobs::ALPN),
      )
      .await
      else {
        continue;
      };
      // stopped once bigger than it may be: not got whole first
      let fetch = self
        .store
        .remote()
        .fetch(conn.clone(), HashAndFormat::raw(hash))
        .stream();
      let got = tokio::time::timeout(CONNECT_WAIT, got_within(fetch, most)).await;
      conn.close(0u32.into(), b"done");
      if matches!(got, Ok(Ok(())))
        && let Ok(BlobStatus::Complete { size }) =
          self.store.blobs().status(hash).await
        && size <= most
      {
        return self
          .store
          .blobs()
          .get_bytes(hash)
          .await
          .map(|b| b.to_vec())
          .map_err(err);
      }
    }
    Err("Not got".into())
  }

  /// Get a book from several holders at once, split between them; then
  /// into `inbox` as `fetch_book`. Through a relay, if not `relay_ok`,
  /// stopped with `RELAY_STOP`, to be got from one holder after another.
  #[allow(clippy::too_many_arguments)]
  pub async fn fetch_book_from_many(
    &self,
    peers: Vec<EndpointId>,
    hash: Hash,
    name: &str,
    size: u64,
    inbox: &Path,
    relay_ok: bool,
    mut progress: impl FnMut(u64, PathKind),
  ) -> Result<Received> {
    let _tag = self
      .store
      .tags()
      .temp_tag(HashAndFormat::raw(hash))
      .await
      .map_err(err)?;
    let downloader = Downloader::new(&self.store, self.endpoint());
    let most = size.min(manifest::MAX_BOOK_BYTES);
    let mut stream = downloader
      .download_with_opts(DownloadOptions::new(
        HashAndFormat::raw(hash),
        peers.clone(),
        SplitStrategy::Split,
      ))
      .stream()
      .await
      .map_err(err)?;
    let mut ticker = tokio::time::interval(Duration::from_secs(1));
    // two checks in a row, not a path changing
    let mut relayed = 0;
    loop {
      tokio::select! {
        item = stream.next() => match item {
          Some(DownloadProgressItem::Progress(done)) => {
            if done > most {
              return Err(TOO_BIG.into());
            }
            progress(done, PathKind::Unknown);
          }
          // a holder gone: the others go on, what came kept
          Some(DownloadProgressItem::DownloadError) => {}
          Some(DownloadProgressItem::Error(e)) => {
            return Err(format!("The transfer failed: {e}"));
          }
          Some(_) => {}
          None => break,
        },
        _ = ticker.tick(), if !relay_ok => {
          relayed = if self.any_relayed(&peers).await { relayed + 1 } else { 0 };
          if relayed >= 2 {
            return Err(RELAY_STOP.into());
          }
        }
      }
    }
    // whole, however many holders failed on the way; else not got
    match self.store.blobs().status(hash).await.map_err(err)? {
      BlobStatus::Complete { .. } => self.export_book(hash, name, inbox).await,
      _ => Err("No holder could send the book".into()),
    }
  }

  /// One of these nodes reached through a relay only, as used now.
  async fn any_relayed(&self, peers: &[EndpointId]) -> bool {
    use iroh::endpoint::TransportAddrUsage;
    for peer in peers {
      let Some(info) = self.endpoint().remote_info(*peer).await else {
        continue;
      };
      let active: Vec<&TransportAddr> = info
        .addrs()
        .filter(|a| matches!(a.usage(), TransportAddrUsage::Active))
        .map(|a| a.addr())
        .collect();
      if !active.is_empty()
        && active.iter().all(|a| matches!(a, TransportAddr::Relay(_)))
      {
        return true;
      }
    }
    false
  }

  /// A book got, from the store into `inbox`: whole, a book, not too big.
  async fn export_book(
    &self,
    hash: Hash,
    name: &str,
    inbox: &Path,
  ) -> Result<Received> {
    let got = match self.store.blobs().status(hash).await.map_err(err)? {
      BlobStatus::Complete { size } => size,
      _ => return Err(format!("{name} was not received whole")),
    };
    if got > manifest::MAX_BOOK_BYTES {
      return Err(format!("{name} is too big"));
    }
    let safe = manifest::safe_file_name(name)
      .filter(|n| manifest::is_book_name(n))
      .ok_or("Not a book")?;
    std::fs::create_dir_all(inbox).map_err(err)?;
    let target = unique_path(inbox, &safe);
    self
      .store
      .blobs()
      .export(hash, &target)
      .finish()
      .await
      .map_err(err)?;
    Ok(Received {
      kind: manifest::ItemKind::Book,
      name: target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or(safe),
      path: target,
      size: got,
      for_name: None,
      book: None,
    })
  }

  /// A book put in the store to publish it in a circle (in place, not
  /// copied), kept by a tag of the circle: its hash and size.
  pub async fn add_book(&self, circle_id: &str, path: &Path) -> Result<(Hash, u64)> {
    let tag = self
      .store
      .add_path_with_opts(AddPathOptions {
        path: path.to_path_buf(),
        format: BlobFormat::Raw,
        mode: ImportMode::TryReference,
      })
      .temp_tag()
      .await
      .map_err(|e| format!("{}: {e}", path.display()))?;
    let hash = tag.hash();
    self
      .store
      .tags()
      .set(
        format!("{CIRCLE_TAG}{circle_id}/{hash}"),
        HashAndFormat::raw(hash),
      )
      .await
      .map_err(err)?;
    let size = match self.store.blobs().status(hash).await.map_err(err)? {
      BlobStatus::Complete { size } => size,
      _ => return Err(format!("{} could not be read", path.display())),
    };
    Ok((hash, size))
  }

  /// The books of circles not in `keep` (`<circle>/<hash>`) left to the gc:
  /// withdrawn, or of a circle left.
  pub async fn keep_books(&self, keep: &HashSet<String>) -> Result<()> {
    let tags = self.store.tags();
    let mut list = tags.list_prefix(CIRCLE_TAG).await.map_err(err)?;
    let mut stale = Vec::new();
    while let Some(info) = list.next().await {
      let info = info.map_err(err)?;
      let name = String::from_utf8_lossy(info.name.as_ref()).to_string();
      let key = name.strip_prefix(CIRCLE_TAG).unwrap_or_default();
      if !keep.contains(key) {
        stale.push(name);
      }
    }
    for name in stale {
      tags.delete(name).await.map_err(err)?;
    }
    Ok(())
  }

  /// Get a book of a circle from a holder into `inbox`, telling the bytes
  /// got so far and how; through a relay, if not `relay_ok`, stopped with
  /// `RELAY_STOP`.
  #[allow(clippy::too_many_arguments)]
  pub async fn fetch_book(
    &self,
    peer: EndpointAddr,
    hash: Hash,
    name: &str,
    size: u64,
    inbox: &Path,
    relay_ok: bool,
    mut progress: impl FnMut(u64, PathKind),
  ) -> Result<Received> {
    let conn = tokio::time::timeout(
      CONNECT_WAIT,
      self.endpoint().connect(peer, iroh_blobs::ALPN),
    )
    .await
    .map_err(|_| "The holder cannot be reached".to_string())?
    .map_err(|e| format!("The holder cannot be reached: {e}"))?;
    let _tag = self
      .store
      .tags()
      .temp_tag(HashAndFormat::raw(hash))
      .await
      .map_err(err)?;
    let most = size.min(manifest::MAX_BOOK_BYTES);
    let mut stream = Box::pin(
      self
        .store
        .remote()
        .fetch(conn.clone(), HashAndFormat::raw(hash))
        .stream(),
    );
    let mut ticker = tokio::time::interval(Duration::from_secs(1));
    let mut relayed = 0;
    loop {
      tokio::select! {
        item = stream.next() => match item {
          Some(GetProgressItem::Progress(done)) => {
            if done > most {
              return Err(TOO_BIG.into());
            }
            progress(done, path_kind(&conn));
          }
          Some(GetProgressItem::Done(_)) | None => break,
          Some(GetProgressItem::Error(e)) => {
            return Err(format!("The transfer failed: {e}"));
          }
        },
        _ = ticker.tick(), if !relay_ok => {
          relayed = if path_kind(&conn) == PathKind::Relay { relayed + 1 } else { 0 };
          if relayed >= 2 {
            return Err(RELAY_STOP.into());
          }
        }
      }
    }
    conn.close(0u32.into(), b"done");
    self.export_book(hash, name, inbox).await
  }

  /// What may be got from now on; the devices counted meanwhile kept.
  pub fn set_allow(&self, mut allow: Allow) {
    if let Ok(mut current) = self.allow.write() {
      allow.keep_counted(&current);
      *current = allow;
    }
  }

  /// Where others reach this node: with its home relay once known; in the
  /// LAN only, its local addresses only.
  pub async fn addr(&self) -> EndpointAddr {
    let ep = self.endpoint();
    if self.relays {
      let _ = tokio::time::timeout(ONLINE_TIMEOUT, ep.online()).await;
    } else {
      // no relay to wait for: the addresses of the sockets, soon known
      let start = tokio::time::Instant::now();
      while ep.addr().ip_addrs().next().is_none() && start.elapsed() < ADDRS_TIMEOUT
      {
        tokio::time::sleep(Duration::from_millis(100)).await;
      }
    }
    let addr = ep.addr();
    if !self.lan_only {
      return addr;
    }
    let local = addr.addrs.iter().filter(|a| match a {
      TransportAddr::Ip(ip) => is_local(ip.ip()),
      _ => false,
    });
    EndpointAddr::from_parts(addr.id, local.cloned())
  }

  #[cfg(test)]
  async fn share_tags(&self) -> Vec<String> {
    let mut list = self.store.tags().list_prefix(SHARE_TAG).await.unwrap();
    let mut names = Vec::new();
    while let Some(info) = list.next().await {
      names.push(String::from_utf8_lossy(info.unwrap().name.as_ref()).to_string());
    }
    names
  }

  /// The addresses of the sockets bound, for the tests
  #[cfg(test)]
  pub fn local_addr(&self) -> EndpointAddr {
    let addrs = self.endpoint().bound_sockets().into_iter().map(|mut a| {
      if a.ip().is_unspecified() {
        a.set_ip(if a.is_ipv4() {
          std::net::Ipv4Addr::LOCALHOST.into()
        } else {
          std::net::Ipv6Addr::LOCALHOST.into()
        });
      }
      TransportAddr::Ip(a)
    });
    EndpointAddr::from_parts(self.endpoint().id(), addrs)
  }

  /// Put files in the store as a collection, the manifest first, kept by a
  /// tag of the share; its root and the hashes of its files.
  pub async fn add_share(
    &self,
    id: &str,
    manifest_bytes: Vec<u8>,
    files: &[(String, PathBuf)],
  ) -> Result<(Hash, Vec<Hash>)> {
    let mut tags = Vec::new();
    let manifest = self
      .store
      .add_bytes(manifest_bytes)
      .temp_tag()
      .await
      .map_err(err)?;
    let mut entries = vec![(MANIFEST_NAME.to_string(), manifest.hash())];
    tags.push(manifest);
    for (name, path) in files {
      // in place, not copied: the books are big, and stay where they are
      let tag = self
        .store
        .add_path_with_opts(AddPathOptions {
          path: path.clone(),
          format: BlobFormat::Raw,
          mode: ImportMode::TryReference,
        })
        .temp_tag()
        .await
        .map_err(|e| format!("{}: {e}", path.display()))?;
      entries.push((name.clone(), tag.hash()));
      tags.push(tag);
    }
    let hashes = entries.iter().map(|(_, h)| *h).collect();
    let collection: Collection = entries.into_iter().collect();
    let root = collection.store(&self.store).await.map_err(err)?;
    self
      .store
      .tags()
      .set(format!("{SHARE_TAG}{id}"), root.hash_and_format())
      .await
      .map_err(err)?;
    Ok((root.hash(), hashes))
  }

  /// The content of the shares not in `ids` left to the gc, e.g. expired
  /// while the node was not running.
  pub async fn keep_shares(&self, ids: &[String]) -> Result<()> {
    let tags = self.store.tags();
    let mut list = tags.list_prefix(SHARE_TAG).await.map_err(err)?;
    let mut stale = Vec::new();
    while let Some(info) = list.next().await {
      let info = info.map_err(err)?;
      let name = String::from_utf8_lossy(info.name.as_ref()).to_string();
      let id = name.strip_prefix(SHARE_TAG).unwrap_or_default();
      if !ids.iter().any(|i| i == id) {
        stale.push(name);
      }
    }
    for name in stale {
      tags.delete(name).await.map_err(err)?;
    }
    Ok(())
  }

  /// The share's content left to the gc
  pub async fn remove_share(&self, id: &str) -> Result<()> {
    self
      .store
      .tags()
      .delete(format!("{SHARE_TAG}{id}"))
      .await
      .map_err(err)?;
    Ok(())
  }

  pub async fn ticket(&self, root: Hash) -> BlobTicket {
    BlobTicket::new(self.addr().await, root, BlobFormat::HashSeq)
  }

  /// Get the manifest of a share, and how its node is reached.
  pub async fn preview(&self, ticket: &BlobTicket) -> Result<Pending> {
    if ticket.format() != BlobFormat::HashSeq {
      return Err("This is not a share of mdSilo".into());
    }
    let root = ticket.hash();
    let tag = self
      .store
      .tags()
      .temp_tag(HashAndFormat::hash_seq(root))
      .await
      .map_err(err)?;
    let conn = tokio::time::timeout(
      CONNECT_WAIT,
      self
        .endpoint()
        .connect(ticket.addr().clone(), iroh_blobs::ALPN),
    )
    .await
    .map_err(|_| "The sender cannot be reached".to_string())?
    .map_err(|e| format!("The sender cannot be reached: {e}"))?;
    // the hash seq, the names (meta) and the manifest, not the books: small,
    // stopped once bigger than they may be
    let request = GetRequest::builder()
      .root(ChunkRanges::all())
      .child(0, ChunkRanges::all())
      .child(1, ChunkRanges::all())
      .build(root);
    let get = self
      .store
      .remote()
      .execute_get(conn.clone(), request)
      .stream();
    tokio::time::timeout(PREVIEW_WAIT, got_within(get, MAX_PREVIEW_BYTES))
      .await
      .map_err(|_| "The sender is too slow to answer".to_string())?
      .map_err(|e| format!("The share cannot be got, stopped or expired? {e}"))?;
    let collection = Collection::load(root, &*self.store).await.map_err(err)?;
    let entries: Vec<(String, Hash)> = collection.iter().cloned().collect();
    let names: Vec<String> = entries.iter().map(|(n, _)| n.clone()).collect();
    let (_, manifest_hash) = entries.first().ok_or("The share is empty")?;
    match self
      .store
      .blobs()
      .status(*manifest_hash)
      .await
      .map_err(err)?
    {
      BlobStatus::Complete { size }
        if size <= manifest::MAX_MANIFEST_BYTES as u64 => {}
      _ => return Err("The manifest of the share is too big".into()),
    }
    let bytes = self
      .store
      .blobs()
      .get_bytes(*manifest_hash)
      .await
      .map_err(err)?;
    let manifest = manifest::read(&bytes, &names)?;
    let path = wait_path(&conn).await;
    Ok(Pending {
      peer: conn.remote_id().to_string(),
      addr: ticket.addr().clone(),
      conn,
      root,
      manifest,
      files: entries.into_iter().skip(1).collect(),
      path,
      _tag: tag,
    })
  }

  /// Get the books of a share, and their annotations, into `inbox`, telling
  /// the bytes got so far and how. Through a relay, if not `relay_ok`, the
  /// transfer stops with `RELAY_STOP` (the share can be got again).
  /// `items`: the names of the items to get, e.g. only the annotations of a
  /// book in the library already; none: all.
  pub async fn receive(
    &self,
    pending: &Pending,
    inbox: &Path,
    relay_ok: bool,
    items: Option<&[String]>,
    mut progress: impl FnMut(u64, PathKind),
  ) -> Result<Vec<Received>> {
    use manifest::ItemKind;
    let books_of_share: HashSet<&str> = pending
      .manifest
      .items
      .iter()
      .filter(|i| i.kind == ItemKind::Book && manifest::is_book_name(&i.name))
      .map(|i| i.name.as_str())
      .collect();
    // with their child in the collection's hash seq
    let wanted: Vec<(&manifest::Item, Hash, u64)> = pending
      .files
      .iter()
      .enumerate()
      .filter_map(|(at, (name, hash))| {
        if items.is_some_and(|items| !items.contains(name)) {
          return None;
        }
        let item = pending.manifest.items.iter().find(|i| &i.name == name)?;
        let ok = match item.kind {
          ItemKind::Book => manifest::is_book_name(name),
          // of a book of the share, got or not
          ItemKind::Annotations => {
            manifest::is_annotations_name(name)
              && item
                .for_name
                .as_deref()
                .is_some_and(|b| books_of_share.contains(b))
          }
          ItemKind::Unknown => false,
        };
        // the names (meta) first, then the manifest
        ok.then_some((item, *hash, at as u64 + 2))
      })
      .collect();
    if items.is_none() && !wanted.iter().any(|(i, _, _)| i.kind == ItemKind::Book) {
      return Err("The share holds no book".into());
    }
    if wanted.is_empty() {
      return Err("Nothing of the share to receive".into());
    }
    let most = manifest::MAX_BOOK_BYTES * pending.files.len() as u64;
    let conn = if pending.conn.close_reason().is_some() {
      tokio::time::timeout(
        CONNECT_WAIT,
        self
          .endpoint()
          .connect(pending.addr.clone(), iroh_blobs::ALPN),
      )
      .await
      .map_err(|_| "The sender cannot be reached".to_string())?
      .map_err(|e| format!("The sender cannot be reached: {e}"))?
    } else {
      pending.conn.clone()
    };
    let remote = self.store.remote();
    let mut stream = if wanted.len() == pending.files.len() {
      Box::pin(
        remote
          .fetch(conn.clone(), HashAndFormat::hash_seq(pending.root))
          .stream(),
      )
    } else {
      // the files wanted only, what is here already left out
      let mut request = GetRequest::builder().root(ChunkRanges::all());
      for (_, _, child) in &wanted {
        request = request.child(*child, ChunkRanges::all());
      }
      let request = request.build(pending.root);
      let missing = remote
        .local_for_request(request)
        .await
        .map_err(err)?
        .missing();
      Box::pin(remote.execute_get(conn.clone(), missing).stream())
    };
    let mut ticker = tokio::time::interval(Duration::from_secs(1));
    // two checks in a row, not a path changing
    let mut relayed = 0;
    loop {
      tokio::select! {
        item = stream.next() => match item {
          Some(GetProgressItem::Progress(done)) => {
            if done > most {
              return Err("The share is bigger than books can be".into());
            }
            progress(done, path_kind(&conn));
          }
          Some(GetProgressItem::Done(_)) | None => break,
          Some(GetProgressItem::Error(e)) => {
            return Err(format!("The transfer failed: {e}"));
          }
        },
        _ = ticker.tick(), if !relay_ok => {
          relayed = if path_kind(&conn) == PathKind::Relay { relayed + 1 } else { 0 };
          if relayed >= 2 {
            return Err(RELAY_STOP.into());
          }
        }
      }
    }
    std::fs::create_dir_all(inbox).map_err(err)?;
    let mut received: Vec<Received> = Vec::new();
    // the books first, the names of their annotations after theirs
    let (books, notes): (Vec<_>, Vec<_>) = wanted
      .into_iter()
      .map(|(i, h, _)| (i, h))
      .partition(|(i, _)| i.kind == ItemKind::Book);
    let mut book_names = std::collections::HashMap::new();
    for (item, hash) in books.into_iter().chain(notes) {
      let name = &item.name;
      let size = match self.store.blobs().status(hash).await.map_err(err)? {
        BlobStatus::Complete { size } => size,
        _ => return Err(format!("{name} was not received whole")),
      };
      let most = match item.kind {
        ItemKind::Book => manifest::MAX_BOOK_BYTES,
        _ => manifest::MAX_ANNOTATIONS_BYTES,
      };
      if size > most {
        return Err(format!("{name} is too big"));
      }
      // annotations: their book got (its name as got), or not
      let for_name = item
        .for_name
        .as_ref()
        .and_then(|b| book_names.get(b))
        .cloned();
      let safe =
        manifest::safe_file_name(name).ok_or("A file of the share has no name")?;
      let target = unique_path(inbox, &safe);
      self
        .store
        .blobs()
        .export(hash, &target)
        .finish()
        .await
        .map_err(err)?;
      let got = target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or(safe);
      if item.kind == ItemKind::Book {
        book_names.insert(name.clone(), got.clone());
      }
      let book = match item.kind {
        ItemKind::Annotations => item.for_name.clone(),
        _ => None,
      };
      received.push(Received {
        kind: item.kind,
        name: got,
        path: target,
        size,
        for_name,
        book,
      });
    }
    Ok(received)
  }

  pub async fn shutdown(&self) {
    if let Some(task) = &self.nearby_task {
      task.abort();
    }
    let _ = self.router.shutdown().await;
    let _ = self.store.shutdown().await;
  }
}

/// A transfer to its end, stopped once more than `most` bytes came.
async fn got_within(
  stream: impl n0_future::Stream<Item = GetProgressItem>,
  most: u64,
) -> Result<()> {
  let mut stream = Box::pin(stream);
  while let Some(item) = stream.next().await {
    match item {
      GetProgressItem::Progress(done) if done > most => {
        return Err("bigger than it may be".into());
      }
      GetProgressItem::Progress(_) => {}
      GetProgressItem::Done(_) => return Ok(()),
      GetProgressItem::Error(e) => return Err(e.to_string()),
    }
  }
  Ok(())
}

/// mDNS for the endpoint, found by mdSilo's nodes only; the nodes it finds
/// kept in `nearby`, by a task. None if it cannot run here (no multicast).
async fn mdns_of(
  endpoint: &Endpoint,
  nearby: Arc<Mutex<HashSet<EndpointId>>>,
) -> Option<AbortHandle> {
  let mdns = match MdnsAddressLookup::builder()
    .service_name(MDNS_SERVICE)
    .build(endpoint.id())
  {
    Ok(mdns) => mdns,
    Err(e) => {
      crate::storage::log_error(format!("Error on [p2p mdns]: {e}"));
      return None;
    }
  };
  let lookups = endpoint.address_lookup().ok()?;
  lookups.add(mdns.clone());
  let mut events = mdns.subscribe().await;
  let task = tokio::spawn(async move {
    while let Some(event) = events.next().await {
      let Ok(mut set) = nearby.lock() else { break };
      match event {
        DiscoveryEvent::Discovered { endpoint_info, .. } => {
          set.insert(endpoint_info.endpoint_id);
        }
        DiscoveryEvent::Expired { endpoint_id } => {
          set.remove(&endpoint_id);
        }
        _ => {}
      }
    }
  });
  Some(task.abort_handle())
}

async fn hello_of(ep: &Endpoint, to: EndpointAddr) -> Result<Hello> {
  let conn = ep.connect(to, offer::ALPN).await.map_err(err)?;
  offer::ask(&conn, &Request::Hello).await
}

/// The requests for what is not shared refused; nor many hashes at once,
/// which would go around the check.
/// The books of circles, to their members only: the node asking known by
/// its connection.
fn guard(
  allow: Arc<RwLock<Allow>>,
  counted: mpsc::UnboundedSender<(String, String)>,
  circles: Arc<CircleStore>,
  synced: Arc<Mutex<HashMap<String, HashSet<String>>>>,
) -> EventSender {
  let mask = EventMask {
    connected: iroh_blobs::provider::events::ConnectMode::Notify,
    get: RequestMode::Intercept,
    get_many: RequestMode::Disabled,
    ..EventMask::DEFAULT
  };
  let (tx, mut rx) = EventSender::channel(32, mask);
  tokio::spawn(async move {
    // the node of each connection, told before its requests
    let mut peers: HashMap<u64, String> = HashMap::new();
    while let Some(msg) = rx.recv().await {
      match msg {
        ProviderMessage::ClientConnectedNotify(msg) => {
          if let Some(id) = msg.endpoint_id {
            peers.insert(msg.connection_id, id.to_string());
          }
        }
        ProviderMessage::ConnectionClosed(msg) => {
          peers.remove(&msg.connection_id);
        }
        ProviderMessage::GetRequestReceived(msg) => {
          let hash = msg.request.hash.to_hex().to_string();
          let ranges = &msg.request.ranges;
          let as_blob = ranges.is_blob();
          let peer = peers.get(&msg.connection_id).map(String::as_str);
          let verdict = allow
            .write()
            .map(|mut a| a.request(&hash, as_blob, reaches_files(ranges), peer))
            .unwrap_or(Verdict::Refused);
          if let Verdict::Counted { share, peer } = &verdict {
            counted.send((share.clone(), peer.clone())).ok();
          }
          let ok = verdict != Verdict::Refused
            || (as_blob
              && peer.is_some_and(|peer| {
                // borrowed, not copied at each request
                let none = HashMap::new();
                let synced = synced.lock();
                circles.may_get(&hash, peer, synced.as_deref().unwrap_or(&none))
              }));
          let res = if ok {
            Ok(())
          } else {
            Err(AbortReason::Permission)
          };
          msg.tx.send(res).await.ok();
        }
        _ => {}
      }
    }
  });
  tx
}

/// A request of a collection reaching its files: the hash seq is at 0,
/// then its children: the names (meta), the manifest, then the files.
fn reaches_files(ranges: &ChunkRangesSeq) -> bool {
  ranges.is_infinite()
    || ranges
      .iter()
      .enumerate()
      .any(|(i, r)| i >= FIRST_FILE && !r.is_empty())
}

/// The offset of the first file in the request of a collection
const FIRST_FILE: usize = 3;

fn path_kind(conn: &Connection) -> PathKind {
  for path in conn.paths().iter() {
    if !path.is_selected() {
      continue;
    }
    return match path.remote_addr() {
      TransportAddr::Ip(addr) if is_local(addr.ip()) => PathKind::Lan,
      TransportAddr::Ip(_) => PathKind::Direct,
      TransportAddr::Relay(_) => PathKind::Relay,
      _ => PathKind::Unknown,
    };
  }
  PathKind::Unknown
}

/// how the peer is reached, a direct path waited for a while
async fn wait_path(conn: &Connection) -> PathKind {
  let start = tokio::time::Instant::now();
  loop {
    let kind = path_kind(conn);
    if matches!(kind, PathKind::Lan | PathKind::Direct)
      || start.elapsed() >= DIRECT_WAIT
    {
      return kind;
    }
    tokio::time::sleep(Duration::from_millis(250)).await;
  }
}

fn is_local(ip: IpAddr) -> bool {
  match ip {
    IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
    IpAddr::V6(v6) => {
      v6.is_loopback()
        || (v6.segments()[0] & 0xfe00) == 0xfc00 // unique local
        || (v6.segments()[0] & 0xffc0) == 0xfe80 // link local
    }
  }
}

/// `dir/name`, or `dir/stem-1.ext`... if taken
fn unique_path(dir: &Path, name: &str) -> PathBuf {
  let first = dir.join(name);
  if !first.exists() {
    return first;
  }
  let (stem, ext) = match name.rfind('.') {
    Some(dot) if dot > 0 => (&name[..dot], &name[dot..]),
    _ => (name, ""),
  };
  (1..)
    .map(|i| dir.join(format!("{stem}-{i}{ext}")))
    .find(|p| !p.exists())
    .unwrap_or(first)
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::p2p::manifest::{Item, ItemKind, Sender};
  use crate::p2p::shares::{Share, Shares};

  fn temp_dir(name: &str) -> PathBuf {
    let dir =
      std::env::temp_dir().join(format!("mdsilo-p2p-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
  }

  fn manifest_of(name: &str, size: u64) -> Vec<u8> {
    serde_json::to_vec(&Manifest {
      version: 1,
      from: Sender {
        name: Some("Alice".into()),
      },
      created_at: String::new(),
      items: vec![Item {
        kind: ItemKind::Book,
        name: name.into(),
        size,
        title: Some("A Book".into()),
        authors: vec!["Someone".into()],
        format: Some("epub".into()),
        book_hash: None,
        for_name: None,
      }],
    })
    .unwrap()
  }

  #[test]
  fn tells_local_addresses() {
    assert!(is_local("192.168.1.2".parse().unwrap()));
    assert!(is_local("10.0.0.1".parse().unwrap()));
    assert!(is_local("fe80::1".parse().unwrap()));
    assert!(is_local("fd00::1".parse().unwrap()));
    assert!(!is_local("8.8.8.8".parse().unwrap()));
    assert!(!is_local("2001:db8::1".parse().unwrap()));
  }

  #[test]
  fn finds_a_free_name() {
    let dir = temp_dir("unique");
    assert_eq!(unique_path(&dir, "a.epub"), dir.join("a.epub"));
    std::fs::write(dir.join("a.epub"), b"").unwrap();
    std::fs::write(dir.join("a-1.epub"), b"").unwrap();
    assert_eq!(unique_path(&dir, "a.epub"), dir.join("a-2.epub"));
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// A book shared by a node, got by another, over the loopback.
  #[tokio::test(flavor = "multi_thread")]
  async fn shares_and_receives_a_book() {
    let dir = temp_dir("transfer");
    let book: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
    let book_path = dir.join("A Book.epub");
    std::fs::write(&book_path, &book).unwrap();

    let sender = Node::start(&dir.join("a"), SecretKey::generate(), &Net::local())
      .await
      .unwrap();
    let receiver = Node::start(&dir.join("b"), SecretKey::generate(), &Net::local())
      .await
      .unwrap();

    let (root, hashes) = sender
      .add_share(
        "s1",
        manifest_of("A Book.epub", book.len() as u64),
        &[("A Book.epub".into(), book_path.clone())],
      )
      .await
      .unwrap();
    let ticket = BlobTicket::new(sender.local_addr(), root, BlobFormat::HashSeq);

    // not shared yet: refused
    assert!(receiver.preview(&ticket).await.is_err());

    let shares = Shares {
      list: vec![Share {
        id: "s1".into(),
        root: root.to_hex().to_string(),
        blobs: hashes.iter().map(|h| h.to_hex().to_string()).collect(),
        titles: vec![],
        ticket: String::new(),
        created_at: 0,
        expires_at: None,
        to: None,
        max_downloads: None,
        for_node: None,
        downloaded_by: vec![],
      }],
    };
    sender.set_allow(shares.allow(0));

    let pending = receiver.preview(&ticket).await.unwrap();
    assert_eq!(pending.manifest.items[0].title.as_deref(), Some("A Book"));
    assert_eq!(pending.peer, sender.id());
    assert_eq!(pending.path, PathKind::Lan);

    let inbox = dir.join("inbox");
    let mut last = 0;
    let received = receiver
      .receive(&pending, &inbox, false, None, |done, _| last = done)
      .await
      .unwrap();
    assert_eq!(received.len(), 1);
    assert_eq!(received[0].name, "A Book.epub");
    assert_eq!(std::fs::read(&received[0].path).unwrap(), book);
    assert!(last > 0);
    // the original stays where it was
    assert_eq!(std::fs::read(&book_path).unwrap(), book);

    // kept while shared, then left to the gc
    sender.keep_shares(&["s1".into()]).await.unwrap();
    assert_eq!(sender.share_tags().await, vec!["share/s1".to_string()]);
    sender.keep_shares(&[]).await.unwrap();
    assert!(sender.share_tags().await.is_empty());

    // stopped: refused again
    sender.set_allow(Allow::default());
    sender.remove_share("s1").await.unwrap();
    let other = Node::start(&dir.join("c"), SecretKey::generate(), &Net::local())
      .await
      .unwrap();
    assert!(other.preview(&ticket).await.is_err());

    sender.shutdown().await;
    receiver.shutdown().await;
    other.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// A book with its annotations; annotations of no book of the share left out.
  #[tokio::test(flavor = "multi_thread")]
  async fn receives_annotations_with_their_book() {
    let dir = temp_dir("annotations");
    let book_path = dir.join("b.epub");
    std::fs::write(&book_path, vec![1u8; 5000]).unwrap();
    let notes_path = dir.join("b.epub.md");
    std::fs::write(&notes_path, b"# My notes").unwrap();
    let stray_path = dir.join("x.epub.md");
    std::fs::write(&stray_path, b"# stray").unwrap();
    let item = |kind, name: &str, for_name: Option<&str>| Item {
      kind,
      name: name.into(),
      size: 1,
      title: None,
      authors: vec![],
      format: None,
      book_hash: None,
      for_name: for_name.map(Into::into),
    };
    let manifest = serde_json::to_vec(&Manifest {
      version: 1,
      from: Sender::default(),
      created_at: String::new(),
      items: vec![
        item(ItemKind::Book, "b.epub", None),
        item(ItemKind::Annotations, "b.epub.md", Some("b.epub")),
        item(ItemKind::Annotations, "x.epub.md", Some("x.epub")),
      ],
    })
    .unwrap();
    let sender = Node::start(&dir.join("a"), SecretKey::generate(), &Net::local())
      .await
      .unwrap();
    let receiver = Node::start(&dir.join("r"), SecretKey::generate(), &Net::local())
      .await
      .unwrap();
    let (root, hashes) = sender
      .add_share(
        "s",
        manifest,
        &[
          ("b.epub".into(), book_path),
          ("b.epub.md".into(), notes_path),
          ("x.epub.md".into(), stray_path),
        ],
      )
      .await
      .unwrap();
    let shares = Shares {
      list: vec![Share {
        id: "s".into(),
        root: root.to_hex().to_string(),
        blobs: hashes.iter().map(|h| h.to_hex().to_string()).collect(),
        titles: vec![],
        ticket: String::new(),
        created_at: 0,
        expires_at: None,
        to: None,
        max_downloads: None,
        for_node: None,
        downloaded_by: vec![],
      }],
    };
    sender.set_allow(shares.allow(0));
    let ticket = BlobTicket::new(sender.local_addr(), root, BlobFormat::HashSeq);
    let pending = receiver.preview(&ticket).await.unwrap();
    let got = receiver
      .receive(&pending, &dir.join("inbox"), false, None, |_, _| {})
      .await
      .unwrap();
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].kind, ItemKind::Book);
    assert_eq!(got[1].kind, ItemKind::Annotations);
    assert_eq!(got[1].for_name.as_deref(), Some("b.epub"));
    assert_eq!(got[1].book.as_deref(), Some("b.epub"));
    assert_eq!(std::fs::read(&got[1].path).unwrap(), b"# My notes");

    // the book in the library already: its annotations only
    let other = Node::start(&dir.join("o"), SecretKey::generate(), &Net::local())
      .await
      .unwrap();
    let pending = other.preview(&ticket).await.unwrap();
    let wanted = ["b.epub.md".to_string()];
    let got = other
      .receive(
        &pending,
        &dir.join("inbox2"),
        false,
        Some(&wanted),
        |_, _| {},
      )
      .await
      .unwrap();
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].kind, ItemKind::Annotations);
    assert_eq!(got[0].for_name, None);
    assert_eq!(got[0].book.as_deref(), Some("b.epub"));
    assert_eq!(std::fs::read(&got[0].path).unwrap(), b"# My notes");
    // the book not got
    let book = HashAndFormat::raw(hashes[1]);
    assert!(
      !other
        .store
        .remote()
        .local(book)
        .await
        .unwrap()
        .is_complete()
    );
    // annotations of no book of the share, or nothing: refused
    let stray = ["x.epub.md".to_string()];
    assert!(
      other
        .receive(
          &pending,
          &dir.join("inbox3"),
          false,
          Some(&stray),
          |_, _| {}
        )
        .await
        .is_err()
    );
    sender.shutdown().await;
    receiver.shutdown().await;
    other.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// A share got by one device only: counted once it gets the books, then
  /// served to it alone.
  #[tokio::test(flavor = "multi_thread")]
  async fn limits_the_devices_that_get_a_share() {
    let dir = temp_dir("limit");
    let book_path = dir.join("b.epub");
    std::fs::write(&book_path, vec![7u8; 20_000]).unwrap();
    let start = |name: &str| {
      let path = dir.join(name);
      async move {
        Node::start(&path, SecretKey::generate(), &Net::local())
          .await
          .unwrap()
      }
    };
    let (sender, first, second) =
      (start("a").await, start("b").await, start("c").await);
    let (root, hashes) = sender
      .add_share(
        "s",
        manifest_of("b.epub", 20_000),
        &[("b.epub".into(), book_path)],
      )
      .await
      .unwrap();
    let mut shares = Shares {
      list: vec![Share {
        id: "s".into(),
        root: root.to_hex().to_string(),
        blobs: hashes.iter().map(|h| h.to_hex().to_string()).collect(),
        titles: vec![],
        ticket: String::new(),
        created_at: 0,
        expires_at: None,
        to: None,
        max_downloads: Some(1),
        for_node: None,
        downloaded_by: vec![],
      }],
    };
    sender.set_allow(shares.allow(0));
    let mut counted = sender.take_downloads().unwrap();
    let ticket = BlobTicket::new(sender.local_addr(), root, BlobFormat::HashSeq);

    // both may preview: not counted
    let pending = first.preview(&ticket).await.unwrap();
    let later = second.preview(&ticket).await.unwrap();
    assert!(counted.try_recv().is_err());
    first
      .receive(&pending, &dir.join("in-b"), false, None, |_, _| {})
      .await
      .unwrap();
    let (id, peer) = counted.recv().await.unwrap();
    assert_eq!((id.as_str(), peer.clone()), ("s", first.id()));
    // the count kept through a new allowance, saved or not yet
    sender.set_allow(shares.allow(0));
    assert!(shares.count(&id, &peer));
    // used up: the other refused, the first served again
    assert!(
      second
        .receive(&later, &dir.join("in-c"), false, None, |_, _| {})
        .await
        .is_err()
    );
    assert!(second.preview(&ticket).await.is_err());
    sender.set_allow(shares.allow(0));
    assert!(first.preview(&ticket).await.is_ok());
    for node in [sender, first, second] {
      node.shutdown().await;
    }
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// Books offered to a node: hello, accepted, declined, or not taken.
  #[tokio::test(flavor = "multi_thread")]
  async fn offers_books() {
    let dir = temp_dir("offer");
    let net = Net::local();
    let (a, b) = (dir.join("a"), dir.join("b"));
    let sender = Node::start(&a, SecretKey::generate(), &net).await.unwrap();
    let receiver = Node::start(&b, SecretKey::generate(), &net).await.unwrap();
    let to = receiver.local_addr();
    let mut offers = receiver.take_offers().unwrap();
    assert!(receiver.take_offers().is_none());
    let ticket =
      BlobTicket::new(sender.local_addr(), Hash::new(b"x"), BlobFormat::HashSeq);
    let offer = Offer {
      ticket: format!("mdsilo:{}", iroh_tickets::Ticket::encode_string(&ticket)),
      from_name: Some("Ann".into()),
      titles: vec!["A Book".into()],
      size: 10,
    };

    // not taking offers: declined at once
    let hello = hello_of(sender.endpoint(), to.clone()).await.unwrap();
    assert_eq!(hello, Hello::default());
    let answer = sender.offer(to.clone(), offer.clone()).await.unwrap();
    assert_eq!(answer, Answer::no("off"));

    receiver.set_hello(Hello {
      name: Some("Bo".into()),
      accepting: true,
    });
    let hello = hello_of(sender.endpoint(), to.clone()).await.unwrap();
    assert_eq!(hello.name.as_deref(), Some("Bo"));
    assert!(hello.accepting);

    // accepted: told who sends, really
    let answering = tokio::spawn(async move {
      let first = offers.recv().await.unwrap();
      let from = first.from.clone();
      let got = first.offer.clone();
      first.reply.send(Answer::yes()).unwrap();
      // the next one declined, its reply dropped
      drop(offers.recv().await.unwrap());
      (from, got)
    });
    let answer = sender.offer(to.clone(), offer.clone()).await.unwrap();
    assert!(answer.accepted);
    let answer = sender.offer(to.clone(), offer.clone()).await.unwrap();
    assert_eq!(answer, Answer::no("declined"));
    let (from, got) = answering.await.unwrap();
    assert_eq!(from, sender.id());
    assert_eq!(got, offer);

    // a share of another node: refused before the user is asked
    let others =
      BlobTicket::new(receiver.local_addr(), Hash::new(b"x"), BlobFormat::HashSeq);
    let passed_off = Offer {
      ticket: format!("mdsilo:{}", iroh_tickets::Ticket::encode_string(&others)),
      ..offer.clone()
    };
    assert_eq!(
      sender.offer(to.clone(), passed_off).await.unwrap(),
      Answer::no("invalid")
    );
    // not a ticket: refused before the user is asked
    let bad = Offer {
      ticket: "nonsense".into(),
      ..offer
    };
    assert_eq!(sender.offer(to, bad).await.unwrap(), Answer::no("invalid"));
    sender.shutdown().await;
    receiver.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// Two nodes find each other by mDNS, and say hello: run by hand, it
  /// needs multicast, `cargo test finds_nodes_nearby -- --ignored`.
  #[tokio::test(flavor = "multi_thread")]
  #[ignore]
  async fn finds_nodes_nearby() {
    let dir = temp_dir("nearby");
    let net = Net {
      mdns: true,
      ..Net::local()
    };
    let (a, b) = (dir.join("a"), dir.join("b"));
    let one = Node::start(&a, SecretKey::generate(), &net).await.unwrap();
    let other = Node::start(&b, SecretKey::generate(), &net).await.unwrap();
    other.set_hello(Hello {
      name: Some("Other".into()),
      accepting: true,
    });
    let mut found = Vec::new();
    for _ in 0..30 {
      found = one.nearby().await;
      if !found.is_empty() {
        break;
      }
      tokio::time::sleep(Duration::from_secs(1)).await;
    }
    assert_eq!(found.len(), 1, "not found by mDNS");
    assert_eq!(found[0].0, other.id());
    assert_eq!(found[0].1.name.as_deref(), Some("Other"));
    one.shutdown().await;
    other.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// A circle: A makes it and publishes a book; C joins by an invite,
  /// syncs the catalog, finds the book and gets it from A, not D who is no
  /// member; E not once removed, then from A and B at once.
  #[tokio::test(flavor = "multi_thread")]
  async fn shares_books_in_a_circle() {
    use super::super::circle::{Invite, Profile, tests::entry};
    let dir = temp_dir("circle");
    let net = Net::local();
    let store_a = Arc::new(CircleStore::open(&dir.join("ca")));
    let store_c = Arc::new(CircleStore::open(&dir.join("cc")));
    let (a, c) = (dir.join("a"), dir.join("c"));
    let node_a = Node::start_with(&a, SecretKey::generate(), &net, store_a.clone())
      .await
      .unwrap();
    let node_c = Node::start_with(&c, SecretKey::generate(), &net, store_c.clone())
      .await
      .unwrap();
    let mut changes = node_c.take_circle_changes().unwrap();

    let book: Vec<u8> = (0..200_000u32).map(|i| (i % 241) as u8).collect();
    let book_path = dir.join("Moby Dick.epub");
    std::fs::write(&book_path, &book).unwrap();
    let profile = |n: &Node| Profile {
      name: None,
      node_ids: vec![n.id()],
    };
    let info = store_a.create("Club", "", profile(&node_a)).unwrap();
    let (hash, size) = node_a.add_book(&info.id, &book_path).await.unwrap();
    assert_eq!(size, book.len() as u64);
    let hex = hash.to_hex().to_string();
    store_a
      .publish(
        &info.id,
        vec![super::super::circle::BookEntry {
          size,
          ..entry(&hex, "Moby Dick")
        }],
      )
      .unwrap();

    let invite = store_a
      .invite(&info.id, false, vec![node_a.local_addr()])
      .unwrap();
    let invite = Invite::decode(&invite).unwrap();
    store_c.join(&invite, profile(&node_c)).unwrap();
    let got = node_c
      .sync_circle(&store_c, &info.id, node_a.local_addr())
      .await
      .unwrap();
    assert_eq!(got, 1);
    // C's own catalog pushed to A
    assert_eq!(store_a.list()[0].members, 2);
    let found = store_c.search("moby", None, &Default::default());
    assert_eq!(found.len(), 1);
    let (_, holders) = store_c.holders(&info.id, &hex, &node_c.id()).unwrap();
    assert_eq!(holders, vec![node_a.id()]);

    let inbox = dir.join("inbox");
    let received = node_c
      .fetch_book(
        node_a.local_addr(),
        hash,
        "Moby Dick.epub",
        size,
        &inbox,
        true,
        |_, _| {},
      )
      .await
      .unwrap();
    assert_eq!(std::fs::read(&received.path).unwrap(), book);
    // not served to a node not in the circle
    let d = dir.join("d");
    let node_d = Node::start(&d, SecretKey::generate(), &net).await.unwrap();
    let outsider = node_d
      .fetch_book(
        node_a.local_addr(),
        hash,
        "Moby Dick.epub",
        size,
        &dir.join("inbox3"),
        true,
        |_, _| {},
      )
      .await;
    assert!(outsider.is_err());
    // a node not in the circle: told at once, not waited for
    let start = Instant::now();
    let probed = tokio::time::timeout(
      Duration::from_secs(3),
      node_c.probe_circle(
        &store_c,
        &info.id,
        node_d.local_addr(),
        Duration::from_secs(3),
      ),
    )
    .await
    .expect("not hung");
    assert_eq!(probed.unwrap_err(), circle::NOT_IN_CIRCLE);
    assert!(start.elapsed() < Duration::from_secs(3));

    // B joins, holds the same book: C gets it from both
    let store_b = Arc::new(CircleStore::open(&dir.join("cb")));
    let b = dir.join("b");
    let node_b = Node::start_with(&b, SecretKey::generate(), &net, store_b.clone())
      .await
      .unwrap();
    store_b.join(&invite, profile(&node_b)).unwrap();
    let (hash_b, _) = node_b.add_book(&info.id, &book_path).await.unwrap();
    assert_eq!(hash_b, hash);
    store_b
      .publish(
        &info.id,
        vec![super::super::circle::BookEntry {
          size,
          ..entry(&hex, "Moby Dick")
        }],
      )
      .unwrap();
    node_b
      .sync_circle(&store_b, &info.id, node_a.local_addr())
      .await
      .unwrap();
    // E joins: removed by A, not served by A; let back, gets the book
    // from A and B at once
    let store_e = Arc::new(CircleStore::open(&dir.join("ce")));
    let e = dir.join("e");
    let node_e = Node::start_with(&e, SecretKey::generate(), &net, store_e.clone())
      .await
      .unwrap();
    store_e.join(&invite, profile(&node_e)).unwrap();
    for peer in [node_a.local_addr(), node_b.local_addr()] {
      node_e.remember(&peer);
      let kind = node_e
        .probe_circle(&store_e, &info.id, peer, Duration::from_secs(3))
        .await
        .unwrap();
      assert_ne!(kind, PathKind::Relay);
    }
    let (_, holders) = store_e.holders(&info.id, &hex, &node_e.id()).unwrap();
    assert_eq!(holders.len(), 2);
    let author_e = store_e
      .members(&info.id)
      .into_iter()
      .find(|m| m.me)
      .unwrap()
      .author;
    store_a.block(&info.id, &author_e, true).unwrap();
    let removed = node_e
      .fetch_book(
        node_a.local_addr(),
        hash,
        "Moby Dick.epub",
        size,
        &dir.join("inbox5"),
        true,
        |_, _| {},
      )
      .await;
    assert!(removed.is_err());
    store_a.block(&info.id, &author_e, false).unwrap();
    let both = node_e
      .fetch_book_from_many(
        vec![node_a.endpoint_id(), node_b.endpoint_id()],
        hash,
        "Moby Dick.epub",
        size,
        &dir.join("inbox4"),
        true,
        |_, _| {},
      )
      .await
      .unwrap();
    assert_eq!(std::fs::read(&both.path).unwrap(), book);
    node_e.shutdown().await;

    // A syncs with C: C told its circle changed
    store_a
      .unpublish(&info.id, std::slice::from_ref(&hex))
      .unwrap();
    node_a
      .sync_circle(&store_a, &info.id, node_c.local_addr())
      .await
      .unwrap();
    assert_eq!(changes.recv().await.as_deref(), Some(info.id.as_str()));
    // withdrawn by A: held by B only
    let (_, holders) = store_c.holders(&info.id, &hex, &node_c.id()).unwrap();
    assert_eq!(holders, vec![node_b.id()]);
    // withdrawn: not served any more, to a node that has not got it
    let other = dir.join("inbox2");
    let res = node_d
      .fetch_book(
        node_a.local_addr(),
        hash,
        "Moby Dick.epub",
        size,
        &other,
        true,
        |_, _| {},
      )
      .await;
    assert!(res.is_err());
    node_d.shutdown().await;
    node_b.shutdown().await;
    node_a.shutdown().await;
    node_c.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// In the LAN only: no relay, only local addresses told.
  #[tokio::test(flavor = "multi_thread")]
  async fn tells_only_local_addresses_in_the_lan() {
    let dir = temp_dir("lan");
    let net = Net {
      lan_only: true,
      ..Net::local()
    };
    let node = Node::start(&dir.join("a"), SecretKey::generate(), &net)
      .await
      .unwrap();
    let addr = node.addr().await;
    assert!(addr.relay_urls().next().is_none());
    assert!(addr.ip_addrs().all(|a| is_local(a.ip())));
    node.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }

  /// The same over the internet, by n0's address lookup and relays, the
  /// ticket telling only the node's address: run by hand, it needs a network,
  /// `cargo test over_the_internet -- --ignored --nocapture`.
  #[tokio::test(flavor = "multi_thread")]
  #[ignore]
  async fn over_the_internet() {
    let dir = temp_dir("internet");
    let book = vec![7u8; 100_000];
    let book_path = dir.join("b.epub");
    std::fs::write(&book_path, &book).unwrap();
    let net = super::super::config::Config::default().net();
    let sender = Node::start(&dir.join("a"), SecretKey::generate(), &net)
      .await
      .unwrap();
    let receiver = Node::start(&dir.join("b"), SecretKey::generate(), &net)
      .await
      .unwrap();
    let (root, hashes) = sender
      .add_share(
        "s",
        manifest_of("b.epub", 100_000),
        &[("b.epub".into(), book_path)],
      )
      .await
      .unwrap();
    let mut allow = Shares::default();
    allow.list.push(Share {
      id: "s".into(),
      root: root.to_hex().to_string(),
      blobs: hashes.iter().map(|h| h.to_hex().to_string()).collect(),
      titles: vec![],
      ticket: String::new(),
      created_at: 0,
      expires_at: None,
      to: None,
      max_downloads: None,
      for_node: None,
      downloaded_by: vec![],
    });
    sender.set_allow(allow.allow(0));
    let ticket = sender.ticket(root).await;
    println!("ticket addr: {:?}", ticket.addr());
    let pending = receiver.preview(&ticket).await.unwrap();
    println!("path: {:?}", pending.path);
    let received = receiver
      .receive(&pending, &dir.join("inbox"), true, None, |_, _| {})
      .await
      .unwrap();
    assert_eq!(std::fs::read(&received[0].path).unwrap(), book);
    sender.shutdown().await;
    receiver.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
