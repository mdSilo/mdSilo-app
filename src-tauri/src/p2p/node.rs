//! A node: an iroh endpoint serving the blob store, and the store, kept in
//! `<data dir>/p2p/blobs`. It serves only the hashes of the shares (see
//! `Allow`), and gets the shares of others. No Tauri in here, for the tests.

use super::manifest::{self, MANIFEST_NAME, Manifest};
use super::shares::Allow;
use iroh::endpoint::{Connection, presets};
use iroh::protocol::Router;
use iroh::{Endpoint, EndpointAddr, RelayMode, SecretKey, TransportAddr};
use iroh_blobs::api::TempTag;
use iroh_blobs::api::blobs::{AddPathOptions, ImportMode};
use iroh_blobs::api::proto::BlobStatus;
use iroh_blobs::api::remote::GetProgressItem;
use iroh_blobs::format::collection::Collection;
use iroh_blobs::protocol::{ChunkRanges, GetRequest};
use iroh_blobs::provider::events::{
  AbortReason, EventMask, EventSender, ProviderMessage, RequestMode,
};
use iroh_blobs::store::GcConfig;
use iroh_blobs::store::fs::FsStore;
use iroh_blobs::store::fs::options::Options;
use iroh_blobs::ticket::BlobTicket;
use iroh_blobs::{BlobFormat, BlobsProtocol, Hash, HashAndFormat};
use n0_future::StreamExt;
use serde::Serialize;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;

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
const SHARE_TAG: &str = "share/";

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
  /// mDNS in the local network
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

  fn builder(&self, key: SecretKey, mdns: bool) -> iroh::endpoint::Builder {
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
    if mdns {
      b = b.address_lookup(iroh_mdns_address_lookup::MdnsAddressLookup::builder());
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
  /// of annotations: the name of their book, as received
  pub for_name: Option<String>,
}

pub struct Node {
  router: Router,
  store: FsStore,
  allow: Arc<RwLock<Allow>>,
  relays: bool,
  lan_only: bool,
}

impl Node {
  pub async fn start(blobs_dir: &Path, key: SecretKey, net: &Net) -> Result<Self> {
    std::fs::create_dir_all(blobs_dir).map_err(err)?;
    let mut options = Options::new(blobs_dir);
    options.gc = Some(GcConfig {
      interval: GC_INTERVAL,
      add_protected: None,
    });
    let store = FsStore::load_with_opts(blobs_dir.join("blobs.db"), options)
      .await
      .map_err(err)?;
    let endpoint = match net.builder(key.clone(), net.mdns).bind().await {
      Ok(endpoint) => endpoint,
      // no multicast here, e.g.: on without mDNS
      Err(e) if net.mdns => {
        crate::storage::log_error(format!("Error on [p2p mdns]: {e}"));
        net.builder(key, false).bind().await.map_err(err)?
      }
      Err(e) => return Err(err(e)),
    };
    let allow = Arc::new(RwLock::new(Allow::default()));
    let blobs = BlobsProtocol::new(&store, Some(guard(allow.clone())));
    let router = Router::builder(endpoint)
      .accept(iroh_blobs::ALPN, blobs)
      .spawn();
    Ok(Self {
      router,
      store,
      allow,
      relays: !matches!(net.relay, RelayMode::Disabled),
      lan_only: net.lan_only,
    })
  }

  fn endpoint(&self) -> &Endpoint {
    self.router.endpoint()
  }

  pub fn id(&self) -> String {
    self.endpoint().id().to_string()
  }

  pub fn set_allow(&self, allow: Allow) {
    if let Ok(mut current) = self.allow.write() {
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
    let conn = self
      .endpoint()
      .connect(ticket.addr().clone(), iroh_blobs::ALPN)
      .await
      .map_err(|e| format!("The sender cannot be reached: {e}"))?;
    // the hash seq, the names (meta) and the manifest, not the books
    let request = GetRequest::builder()
      .root(ChunkRanges::all())
      .child(0, ChunkRanges::all())
      .child(1, ChunkRanges::all())
      .build(root);
    self
      .store
      .remote()
      .execute_get(conn.clone(), request)
      .await
      .map_err(|e| format!("The share cannot be got, stopped or expired? {e}"))?;
    let collection = Collection::load(root, &*self.store).await.map_err(err)?;
    let entries: Vec<(String, Hash)> = collection.iter().cloned().collect();
    let names: Vec<String> = entries.iter().map(|(n, _)| n.clone()).collect();
    let (_, manifest_hash) = entries.first().ok_or("The share is empty")?;
    let bytes = self
      .store
      .blobs()
      .get_bytes(*manifest_hash)
      .await
      .map_err(err)?;
    let manifest = manifest::parse(&bytes)?;
    manifest::check_names(&manifest, &names)?;
    let path = wait_path(&conn).await;
    Ok(Pending {
      peer: conn.remote_id().to_string(),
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
  pub async fn receive(
    &self,
    pending: &Pending,
    inbox: &Path,
    relay_ok: bool,
    mut progress: impl FnMut(u64, PathKind),
  ) -> Result<Vec<Received>> {
    use manifest::ItemKind;
    let wanted: Vec<(&manifest::Item, Hash)> = pending
      .files
      .iter()
      .filter_map(|(name, hash)| {
        let item = pending.manifest.items.iter().find(|i| &i.name == name)?;
        let ok = match item.kind {
          ItemKind::Book => manifest::is_book_name(name),
          ItemKind::Annotations => manifest::is_annotations_name(name),
          ItemKind::Unknown => false,
        };
        ok.then_some((item, *hash))
      })
      .collect();
    if !wanted.iter().any(|(i, _)| i.kind == ItemKind::Book) {
      return Err("The share holds no book".into());
    }
    let most = manifest::MAX_BOOK_BYTES * pending.files.len() as u64;
    let mut stream = Box::pin(
      self
        .store
        .remote()
        .fetch(pending.conn.clone(), HashAndFormat::hash_seq(pending.root))
        .stream(),
    );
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
            progress(done, path_kind(&pending.conn));
          }
          Some(GetProgressItem::Done(_)) | None => break,
          Some(GetProgressItem::Error(e)) => {
            return Err(format!("The transfer failed: {e}"));
          }
        },
        _ = ticker.tick(), if !relay_ok => {
          relayed = if path_kind(&pending.conn) == PathKind::Relay { relayed + 1 } else { 0 };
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
      let for_name = match item.kind {
        ItemKind::Annotations => {
          let book = item.for_name.as_ref().and_then(|b| book_names.get(b));
          // annotations of no book of the share: left out
          let Some(book) = book else { continue };
          Some(String::clone(book))
        }
        _ => None,
      };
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
      received.push(Received {
        kind: item.kind,
        name: got,
        path: target,
        size,
        for_name,
      });
    }
    Ok(received)
  }

  pub async fn shutdown(&self) {
    let _ = self.router.shutdown().await;
    let _ = self.store.shutdown().await;
  }
}

/// The requests for what is not shared refused; nor many hashes at once,
/// which would go around the check.
fn guard(allow: Arc<RwLock<Allow>>) -> EventSender {
  let mask = EventMask {
    get: RequestMode::Intercept,
    get_many: RequestMode::Disabled,
    ..EventMask::DEFAULT
  };
  let (tx, mut rx) = EventSender::channel(32, mask);
  tokio::spawn(async move {
    while let Some(msg) = rx.recv().await {
      if let ProviderMessage::GetRequestReceived(msg) = msg {
        let hash = msg.request.hash.to_hex().to_string();
        let as_blob = msg.request.ranges.is_blob();
        let ok = allow.read().is_ok_and(|a| a.allows(&hash, as_blob));
        let res = if ok {
          Ok(())
        } else {
          Err(AbortReason::Permission)
        };
        msg.tx.send(res).await.ok();
      }
    }
  });
  tx
}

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
      .receive(&pending, &inbox, false, |done, _| last = done)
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
      }],
    };
    sender.set_allow(shares.allow(0));
    let ticket = BlobTicket::new(sender.local_addr(), root, BlobFormat::HashSeq);
    let pending = receiver.preview(&ticket).await.unwrap();
    let got = receiver
      .receive(&pending, &dir.join("inbox"), false, |_, _| {})
      .await
      .unwrap();
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].kind, ItemKind::Book);
    assert_eq!(got[1].kind, ItemKind::Annotations);
    assert_eq!(got[1].for_name.as_deref(), Some("b.epub"));
    assert_eq!(std::fs::read(&got[1].path).unwrap(), b"# My notes");
    sender.shutdown().await;
    receiver.shutdown().await;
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
    });
    sender.set_allow(allow.allow(0));
    let ticket = sender.ticket(root).await;
    println!("ticket addr: {:?}", ticket.addr());
    let pending = receiver.preview(&ticket).await.unwrap();
    println!("path: {:?}", pending.path);
    let received = receiver
      .receive(&pending, &dir.join("inbox"), true, |_, _| {})
      .await
      .unwrap();
    assert_eq!(std::fs::read(&received[0].path).unwrap(), book);
    sender.shutdown().await;
    receiver.shutdown().await;
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
