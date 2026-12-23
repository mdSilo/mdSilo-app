//! Circles: invite-only groups whose members publish the books they share
//! into a catalog that syncs to every member; searched locally, the books
//! got from their holders. See docs/p2p-sharing.md §16.
//!
//! Not iroh-docs (§16.2 as first designed): its latest release needs an
//! older iroh-blobs than the one used here. The same model, on our own:
//!
//! - A circle is an ed25519 key: its public key is the circle id. Knowing
//!   the id lets a node sync the catalog (read); the secret key lets it
//!   publish (write), as with an iroh-docs namespace. Member invites carry
//!   the secret, read-only invites only the id.
//! - Each member has an author key in each circle. Its catalog (profile,
//!   books, and for the creator the circle's meta) is one signed document,
//!   with a sequence number; it carries a membership signature, by the
//!   circle's key over the author: only writers can make one.
//! - Syncing: two nodes tell each other what they have (author → seq), and
//!   send the newer catalogs (`ALPN`, one stream, framed JSON).
//! - The creator's meta is trusted from the creator's author only, as told
//!   by the invite: name, description, members removed.
//!
//! On disk, in `<data dir>/p2p/circles/<id>/`: `circle.json` (its secrets,
//! private) and `catalogs/<author>.json`.

use super::manifest;
use iroh::endpoint::{Connection, RecvStream, SendStream};
use iroh::protocol::{AcceptError, ProtocolHandler};
use iroh::{EndpointAddr, PublicKey, SecretKey, Signature};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::mpsc;

pub const ALPN: &[u8] = b"mdsilo/circle/1";
pub const INVITE_PREFIX: &str = "mdsilo-circle:";
pub const FORMAT_VERSION: u32 = 1;
/// the first byte of an invite; `{`, of the JSON ones made before, is not one
const INVITE_FORMAT: u8 = 2;
/// the bytes of the checksum of an invite, its last ones in any format
const INVITE_CHECKSUM: usize = 4;
/// an entry, as JSON, at most
pub const MAX_ENTRY_BYTES: usize = 4096;
/// entries of a member, at most
pub const MAX_ENTRIES: usize = 10_000;
/// a message of the sync, at most
const MAX_FRAME: usize = 48 << 20;
/// the first message of a sync, from a node not known yet, at most: what it
/// has (author → seq), not catalogs
const MAX_HELLO_FRAME: usize = 2 << 20;
/// waited for the hello of a node syncing
const HELLO_WAIT: std::time::Duration = std::time::Duration::from_secs(10);
/// a sync answered, at most so long
const SESSION_WAIT: std::time::Duration = std::time::Duration::from_secs(180);
/// a sync asked for, at most so long: under `SESSION_WAIT`, so the asker
/// gives up first
pub const SYNC_SESSION_WAIT: std::time::Duration =
  std::time::Duration::from_secs(150);
/// waited for each frame of a sync: a member slow to send stopped
const FRAME_WAIT: std::time::Duration = std::time::Duration::from_secs(30);
/// frames of catalogs in a sync, at most: what is left comes next time
const MAX_BATCHES: usize = 256;
/// syncs answered at once, at most: others closed as busy
const MAX_SESSIONS: usize = 32;
/// members removed, as the creator tells, at most
const MAX_BLOCKED: usize = 10_000;
/// catalogs sent in frames of about so many bytes, a bigger one alone: a
/// large circle synced however many its members (one catalog, at most
/// `MAX_ENTRIES` entries, fits in `MAX_FRAME`)
/// (tiny in the tests: their syncs go in several frames)
const BATCH_BYTES: usize = if cfg!(test) { 1500 } else { 4 << 20 };
/// in the length of a frame: its bytes are deflated (to who reads them)
const DEFLATED: u32 = 1 << 31;
/// a frame smaller sent as it is: not worth deflating
const DEFLATE_FROM: usize = if cfg!(test) { 64 } else { 1024 };
/// the inviters of an invite kept, at most
const MAX_INVITE_PEERS: usize = 8;
const MAX_NAME_CHARS: usize = 80;
const MAX_DESCRIPTION_CHARS: usize = 1000;
/// a cover thumbnail, at most
pub const MAX_COVER_BYTES: usize = 32 * 1024;
/// results of a search, at most
pub const MAX_RESULTS: usize = 500;
const MEMBER_CONTEXT: &[u8] = b"mdsilo-circle-member\0";

type Result<T> = std::result::Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
  e.to_string()
}

fn hex(bytes: &[u8]) -> String {
  bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex<const N: usize>(text: &str) -> Option<[u8; N]> {
  if text.len() != N * 2 {
    return None;
  }
  let mut out = [0u8; N];
  for (i, chunk) in text.as_bytes().chunks(2).enumerate() {
    let s = std::str::from_utf8(chunk).ok()?;
    out[i] = u8::from_str_radix(s, 16).ok()?;
  }
  Some(out)
}

fn key_of(hex_secret: &str) -> Option<SecretKey> {
  unhex::<32>(hex_secret).map(|b| SecretKey::from_bytes(&b))
}

fn sig_of(text: &str) -> Option<Signature> {
  unhex::<64>(text).map(|b| Signature::from_bytes(&b))
}

fn clean(text: &str, most: usize) -> String {
  text
    .trim()
    .chars()
    .filter(|c| !c.is_control() && !manifest::is_bidi(*c))
    .take(most)
    .collect()
}

fn is_hash(text: &str) -> bool {
  text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// A book in a catalog
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookEntry {
  /// BLAKE3 of the file, hex: what is got, and verified
  pub hash: String,
  pub title: String,
  #[serde(default)]
  pub authors: Vec<String>,
  #[serde(default)]
  pub lang: Option<String>,
  #[serde(default)]
  pub format: Option<String>,
  pub size: u64,
  /// its file name
  pub name: String,
  /// partial MD5, as the library's book hash: "in your library"
  #[serde(default)]
  pub book_hash: Option<String>,
  /// BLAKE3 of a cover thumbnail (JPEG, at most `MAX_COVER_BYTES`), got
  /// from the holders as the book
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub cover: Option<String>,
  pub published_at: String,
  /// title, authors and file name, lower case: what a search matches, made
  /// once when the entry is checked, not at each search
  #[serde(skip)]
  pub text: String,
}

impl BookEntry {
  /// Fit to show and to get, else none: not indexed.
  fn checked(&self) -> Option<Self> {
    let name =
      manifest::safe_file_name(&self.name).filter(|n| manifest::is_book_name(n))?;
    let title = clean(&self.title, 300);
    if !is_hash(&self.hash)
      || title.is_empty()
      || self.size == 0
      || self.size > manifest::MAX_BOOK_BYTES
    {
      return None;
    }
    let entry = Self {
      hash: self.hash.clone(),
      title,
      authors: self
        .authors
        .iter()
        .take(20)
        .map(|a| clean(a, 200))
        .collect(),
      lang: self.lang.as_deref().map(|l| clean(l, 20)),
      format: self.format.as_deref().map(|f| clean(f, 10).to_lowercase()),
      size: self.size,
      name,
      book_hash: self.book_hash.clone().filter(|h| h.len() <= 64),
      cover: self.cover.clone().filter(|c| is_hash(c)),
      published_at: clean(&self.published_at, 40),
      text: String::new(),
    };
    let entry = Self {
      text: format!("{} {} {}", entry.title, entry.authors.join(" "), entry.name)
        .to_lowercase(),
      ..entry
    };
    let bytes = serde_json::to_vec(&entry).ok()?;
    (bytes.len() <= MAX_ENTRY_BYTES).then_some(entry)
  }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
  #[serde(default)]
  pub name: Option<String>,
  /// the node ids of this member: where its books are got
  #[serde(default)]
  pub node_ids: Vec<String>,
}

/// The circle as its creator tells it
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleMeta {
  pub name: String,
  #[serde(default)]
  pub description: String,
  /// authors removed: their entries not shown, their books not got
  #[serde(default)]
  pub blocked: Vec<String>,
}

/// What a member publishes in a circle: signed as a whole
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogBody {
  pub version: u32,
  pub circle: String,
  pub author: String,
  /// higher: newer
  pub seq: u64,
  pub updated_at: String,
  #[serde(default)]
  pub profile: Profile,
  /// the creator's only
  #[serde(default)]
  pub meta: Option<CircleMeta>,
  #[serde(default)]
  pub books: Vec<BookEntry>,
  /// the member left the circle: not counted, not synced with, not served;
  /// its catalog kept, an older one not taken back
  #[serde(default, skip_serializing_if = "std::ops::Not::not")]
  pub left: bool,
}

/// A catalog with its signatures, as synced: `payload` is the body's JSON,
/// signed as these bytes
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedCatalog {
  pub payload: String,
  /// by the circle's key, over the author: a writer made it
  pub membership: String,
  /// by the author, over the payload
  pub sig: String,
}

fn membership_message(author: &PublicKey) -> Vec<u8> {
  [MEMBER_CONTEXT, author.as_bytes()].concat()
}

impl SignedCatalog {
  fn sign(
    body: &CatalogBody,
    author: &SecretKey,
    circle: &SecretKey,
  ) -> Result<Self> {
    let payload = serde_json::to_string(body).map_err(err)?;
    let membership = circle.sign(&membership_message(&author.public()));
    let sig = author.sign(payload.as_bytes());
    Ok(Self {
      payload,
      membership: hex(&membership.to_bytes()),
      sig: hex(&sig.to_bytes()),
    })
  }

  /// The body, if signed by its author, a writer of the circle `circle`;
  /// its entries not fit left out.
  pub fn verify(&self, circle: &str) -> Result<CatalogBody> {
    let bad = |why: &str| format!("Catalog refused: {why}");
    let circle_key = PublicKey::from_str(circle).map_err(|_| bad("circle"))?;
    let mut body: CatalogBody =
      serde_json::from_str(&self.payload).map_err(|_| bad("not a catalog"))?;
    if body.circle != circle {
      return Err(bad("another circle"));
    }
    let author = PublicKey::from_str(&body.author).map_err(|_| bad("author"))?;
    let membership = sig_of(&self.membership).ok_or_else(|| bad("membership"))?;
    circle_key
      .verify(&membership_message(&author), &membership)
      .map_err(|_| bad("not a member"))?;
    let sig = sig_of(&self.sig).ok_or_else(|| bad("signature"))?;
    author
      .verify(self.payload.as_bytes(), &sig)
      .map_err(|_| bad("signature"))?;
    let mut seen = HashSet::new();
    body.books = body
      .books
      .iter()
      .filter_map(BookEntry::checked)
      .filter(|b| seen.insert(b.hash.clone()))
      .take(MAX_ENTRIES)
      .collect();
    body.profile = Profile {
      name: body
        .profile
        .name
        .as_deref()
        .map(|n| clean(n, 64))
        .filter(|n| !n.is_empty()),
      node_ids: body
        .profile
        .node_ids
        .iter()
        .filter(|id| PublicKey::from_str(id).is_ok())
        .take(8)
        .cloned()
        .collect(),
    };
    // the creator's only (as the readers check), still made fit to show
    body.meta = body.meta.map(|m| {
      let mut seen = HashSet::new();
      CircleMeta {
        name: clean(&m.name, MAX_NAME_CHARS),
        description: clean(&m.description, MAX_DESCRIPTION_CHARS),
        blocked: m
          .blocked
          .into_iter()
          .filter(|a| PublicKey::from_str(a).is_ok() && seen.insert(a.clone()))
          .take(MAX_BLOCKED)
          .collect(),
      }
    });
    Ok(body)
  }
}

/// A circle as this device knows it: its secrets kept private
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleState {
  pub id: String,
  /// as invited, until the creator's meta tells otherwise
  pub name: String,
  #[serde(default)]
  pub description: String,
  /// the creator's author id
  pub creator: String,
  /// this device's author key in the circle
  pub author_secret: String,
  /// the circle's key: publishing, member invites. None: read only
  #[serde(default)]
  pub circle_secret: Option<String>,
  pub joined_at: i64,
  /// whom to sync with first: the inviter
  #[serde(default)]
  pub peers: Vec<EndpointAddr>,
  /// when the user last looked at the circle (ms): the books seen since
  /// are new; none yet, none new
  #[serde(default)]
  pub viewed_at: Option<i64>,
}

impl CircleState {
  fn author(&self) -> Option<SecretKey> {
    key_of(&self.author_secret)
  }

  pub fn author_id(&self) -> String {
    self
      .author()
      .map(|k| k.public().to_string())
      .unwrap_or_default()
  }

  pub fn writable(&self) -> bool {
    self.circle_secret.is_some()
  }
}

/// An invite to a circle, as text
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
  pub v: u32,
  pub circle: String,
  pub name: String,
  pub creator: String,
  /// the circle's key: a member invite
  #[serde(default)]
  pub secret: Option<String>,
  #[serde(default)]
  pub peers: Vec<EndpointAddr>,
}

/// An invite as written in its text: the keys in bytes, for a short code
#[derive(Serialize, Deserialize)]
struct CompactInvite {
  access: Access,
  creator: PublicKey,
  name: String,
  peers: Vec<EndpointAddr>,
}

/// The circle: by its key, which tells its id too, or only by its id
#[derive(Serialize, Deserialize)]
enum Access {
  Write([u8; 32]),
  Read(PublicKey),
}

/// tells a mistyped or cut code, not a forged one
fn checksum(bytes: &[u8]) -> [u8; INVITE_CHECKSUM] {
  let hash = iroh_blobs::Hash::new(bytes);
  std::array::from_fn(|i| hash.as_bytes()[i])
}

impl Invite {
  /// `INVITE_FORMAT`, the compact invite, a checksum: in base64url
  pub fn encode(&self) -> Result<String> {
    use base64::Engine;
    let circle = PublicKey::from_str(&self.circle).map_err(err)?;
    let access = match &self.secret {
      Some(secret) => {
        let key = key_of(secret)
          .filter(|key| key.public() == circle)
          .ok_or("Not the key of this circle")?;
        Access::Write(key.to_bytes())
      }
      None => Access::Read(circle),
    };
    let compact = CompactInvite {
      access,
      creator: PublicKey::from_str(&self.creator).map_err(err)?,
      name: self.name.clone(),
      peers: self.peers.clone(),
    };
    let mut bytes = vec![INVITE_FORMAT];
    bytes.extend(postcard::to_stdvec(&compact).map_err(err)?);
    bytes.extend(checksum(&bytes));
    Ok(format!(
      "{INVITE_PREFIX}{}",
      base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    ))
  }

  pub fn decode(text: &str) -> Result<Self> {
    use base64::Engine;
    let bad = || "This is not an invite to a circle".to_string();
    let text: String = text.split_whitespace().collect();
    let body = text.strip_prefix(INVITE_PREFIX).ok_or_else(bad)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
      .decode(body)
      .map_err(|_| bad())?;
    // JSON: an invite made by mdSilo up to 0.8.4
    if bytes.first() == Some(&b'{') {
      return Self::decode_json(&bytes);
    }
    let (content, sum) = bytes
      .split_last_chunk::<INVITE_CHECKSUM>()
      .ok_or_else(bad)?;
    let (format, compact) = content.split_first().ok_or_else(bad)?;
    if checksum(content) != *sum {
      return Err(bad());
    }
    if *format > INVITE_FORMAT {
      return Err("This invite was made by a newer version of mdSilo".into());
    }
    if *format != INVITE_FORMAT {
      return Err(bad());
    }
    let (mut compact, rest): (CompactInvite, _) =
      postcard::take_from_bytes(compact).map_err(|_| bad())?;
    if !rest.is_empty() {
      return Err(bad());
    }
    compact.peers.truncate(MAX_INVITE_PEERS);
    let (circle, secret) = match compact.access {
      Access::Write(key) => (SecretKey::from_bytes(&key).public(), Some(hex(&key))),
      Access::Read(circle) => (circle, None),
    };
    Ok(Invite {
      v: FORMAT_VERSION,
      circle: circle.to_string(),
      name: compact.name,
      creator: compact.creator.to_string(),
      secret,
      peers: compact.peers,
    })
  }

  fn decode_json(json: &[u8]) -> Result<Self> {
    let bad = || "This is not an invite to a circle".to_string();
    let mut invite: Invite = serde_json::from_slice(json).map_err(|_| bad())?;
    if invite.v == 0 || invite.v > FORMAT_VERSION {
      return Err("This invite was made by a newer version of mdSilo".into());
    }
    invite.peers.truncate(MAX_INVITE_PEERS);
    let circle = PublicKey::from_str(&invite.circle).map_err(|_| bad())?;
    PublicKey::from_str(&invite.creator).map_err(|_| bad())?;
    if let Some(secret) = &invite.secret {
      // the key of this circle, not another's
      let key = key_of(secret).ok_or_else(bad)?;
      if key.public() != circle {
        return Err(bad());
      }
    }
    Ok(invite)
  }
}

/// A circle, as listed
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleInfo {
  pub id: String,
  pub name: String,
  pub description: String,
  /// this device made it
  pub creator: bool,
  pub read_only: bool,
  /// members whose catalogs are known, this one too
  pub members: usize,
  pub books: usize,
  /// the books this device publishes
  pub mine: usize,
  pub author: String,
  /// the books new since the user last looked
  pub new_books: usize,
}

/// A holder of a book in a circle
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Holder {
  pub author: String,
  pub name: Option<String>,
  pub node_ids: Vec<String>,
}

/// What the books searched must be: of a format, in a language; any if none.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filters {
  pub format: Option<String>,
  /// its first subtag, e.g. `en` for `en-US` too
  pub lang: Option<String>,
  /// the books new since the user last looked only
  #[serde(default)]
  pub new_only: bool,
}

impl Filters {
  fn allows(&self, entry: &BookEntry) -> bool {
    let wanted = |want: &Option<String>, got: Option<String>| {
      want
        .as_deref()
        .map(str::trim)
        .filter(|w| !w.is_empty())
        .is_none_or(|w| got.is_some_and(|g| g.eq_ignore_ascii_case(w)))
    };
    wanted(&self.format, entry.format.as_deref().map(format_of))
      && wanted(&self.lang, entry.lang.as_deref().and_then(lang_of))
  }
}

/// a format as filtered: lower case
fn format_of(format: &str) -> String {
  format.trim().to_ascii_lowercase()
}

/// a language as filtered: its first subtag, lower case
fn lang_of(lang: &str) -> Option<String> {
  let first = lang.trim().split(['-', '_']).next()?.to_ascii_lowercase();
  (!first.is_empty()).then_some(first)
}

/// The formats and languages of the books of the circles (or one), to
/// filter by: sorted, each once.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Facets {
  pub formats: Vec<String>,
  pub langs: Vec<String>,
}

/// A book found: one result for a file, however many hold it
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleBook {
  pub circle: String,
  pub circle_name: String,
  #[serde(flatten)]
  pub entry: BookEntry,
  pub holders: Vec<Holder>,
  /// this device publishes it
  pub mine: bool,
  /// seen since the user last looked at the circle
  pub new: bool,
}

pub struct CircleData {
  pub state: CircleState,
  /// by author: verified
  pub catalogs: HashMap<String, (SignedCatalog, CatalogBody)>,
  /// by author: every node id its catalogs ever told, kept in `nodes.json`;
  /// a member removed is not served by an old node of its own, even once
  /// its catalog tells none
  pub nodes: HashMap<String, HashSet<String>>,
  /// by book hash: when this device first saw it in the circle (ms), kept
  /// in `seen.json`; 0 if there before this was kept
  pub seen: HashMap<String, i64>,
}

impl CircleData {
  /// The books of the members' catalogs not seen before, noted as seen
  /// at `now`, and those gone forgotten: whether that changed anything.
  fn note_seen(&mut self, now: i64) -> bool {
    let all: HashSet<String> = self
      .members()
      .flat_map(|b| b.books.iter().map(|e| e.hash.clone()))
      .collect();
    let before = self.seen.len();
    self.seen.retain(|h, _| all.contains(h));
    let mut changed = self.seen.len() != before;
    for hash in all {
      if let std::collections::hash_map::Entry::Vacant(e) = self.seen.entry(hash) {
        e.insert(now);
        changed = true;
      }
    }
    changed
  }

  /// A book of others seen since the user last looked at the circle
  fn is_new(&self, hash: &str, mine: bool) -> bool {
    !mine
      && self
        .state
        .viewed_at
        .is_some_and(|v| self.seen.get(hash).is_some_and(|s| *s > v))
  }

  /// The node ids of a catalog noted as the author's: any new.
  fn note_nodes(&mut self, body: &CatalogBody) -> bool {
    let known = self.nodes.entry(body.author.clone()).or_default();
    let mut new = false;
    for node in &body.profile.node_ids {
      new |= known.insert(node.clone());
    }
    new
  }

  /// the creator's meta, if known
  fn meta(&self) -> Option<&CircleMeta> {
    self
      .catalogs
      .get(&self.state.creator)
      .and_then(|(_, b)| b.meta.as_ref())
  }

  fn blocked(&self) -> HashSet<&str> {
    self
      .meta()
      .map(|m| m.blocked.iter().map(|s| s.as_str()).collect())
      .unwrap_or_default()
  }

  /// the catalogs of the members not removed, nor gone
  fn members(&self) -> impl Iterator<Item = &CatalogBody> {
    let blocked = self.blocked();
    self
      .catalogs
      .values()
      .map(|(_, b)| b)
      .filter(move |b| !b.left && !blocked.contains(b.author.as_str()))
  }

  /// The entry shown of a book several members hold, the same whatever the
  /// order they are read in: this device's, else the creator's, else the
  /// one most of them tell, else the first author's. Not the one a single
  /// member made up, unless it is the creator.
  fn pick<'a>(
    &self,
    found: &[(&'a CatalogBody, &'a BookEntry)],
  ) -> Option<&'a BookEntry> {
    let me = self.state.author_id();
    let rank = |(body, entry): &(&CatalogBody, &BookEntry)| {
      let told = found.iter().filter(|(_, e)| same_book(e, entry)).count();
      (
        body.author == me,
        body.author == self.state.creator,
        told,
        std::cmp::Reverse(body.author.clone()),
      )
    };
    found
      .iter()
      .max_by(|a, b| rank(a).cmp(&rank(b)))
      .map(|(_, e)| *e)
  }

  fn info(&self) -> CircleInfo {
    let meta = self.meta();
    let author = self.state.author_id();
    let mut hashes = HashSet::new();
    let mut members = 0;
    for body in self.members() {
      members += 1;
      hashes.extend(body.books.iter().map(|b| b.hash.as_str()));
    }
    let mine: HashSet<&str> = self
      .catalogs
      .get(&author)
      .map(|(_, b)| b.books.iter().map(|e| e.hash.as_str()).collect())
      .unwrap_or_default();
    let new_books = hashes
      .iter()
      .filter(|h| self.is_new(h, mine.contains(*h)))
      .count();
    CircleInfo {
      id: self.state.id.clone(),
      name: meta
        .map(|m| m.name.clone())
        .unwrap_or_else(|| self.state.name.clone()),
      description: meta
        .map(|m| m.description.clone())
        .unwrap_or_else(|| self.state.description.clone()),
      creator: self.state.creator == author,
      read_only: !self.state.writable(),
      members,
      books: hashes.len(),
      mine: self
        .catalogs
        .get(&author)
        .map(|(_, b)| b.books.len())
        .unwrap_or(0),
      author,
      new_books,
    }
  }
}

/// Two entries telling the same of a book, but when published
fn same_book(a: &BookEntry, b: &BookEntry) -> bool {
  a.title == b.title
    && a.authors == b.authors
    && a.lang == b.lang
    && a.format == b.format
    && a.size == b.size
    && a.name == b.name
    && a.cover == b.cover
}

/// The circles of this device, on disk and in memory
pub struct CircleStore {
  dir: PathBuf,
  circles: RwLock<HashMap<String, CircleData>>,
  /// what `may_get` looks up, made again from `circles` on every change
  index: RwLock<ServeIndex>,
  /// the files of the catalogs got written one sync at a time, the
  /// latest each: not an older one over a newer
  saving: std::sync::Mutex<()>,
}

/// Who may get the blobs this device publishes, looked up by hash: asked
/// on every request of a peer, the circles not walked then.
#[derive(Debug, Default)]
struct ServeIndex {
  /// blob (book or cover) → the circles this device publishes it in
  published: HashMap<String, Vec<String>>,
  /// by circle: the nodes of its members
  members: HashMap<String, HashSet<String>>,
  /// by circle: the nodes ever told by members removed
  removed: HashMap<String, HashSet<String>>,
}

impl ServeIndex {
  fn of(circles: &HashMap<String, CircleData>) -> Self {
    let mut index = Self::default();
    for (id, data) in circles {
      let me = data.state.author_id();
      let Some((_, mine)) = data.catalogs.get(&me) else {
        continue;
      };
      if mine.books.is_empty() {
        continue;
      }
      for entry in &mine.books {
        for hash in hashes_of(entry) {
          let ids = index.published.entry(hash).or_default();
          if !ids.contains(id) {
            ids.push(id.clone());
          }
        }
      }
      // by any node its catalogs ever told: a catalog of a member removed,
      // telling no node now, would let its old ones through
      let mut removed = HashSet::new();
      for author in data.blocked() {
        removed.extend(data.nodes.get(author).into_iter().flatten().cloned());
        if let Some((_, b)) = data.catalogs.get(author) {
          removed.extend(b.profile.node_ids.iter().cloned());
        }
      }
      let members = data
        .members()
        .flat_map(|b| b.profile.node_ids.iter().cloned())
        .collect();
      index.members.insert(id.clone(), members);
      index.removed.insert(id.clone(), removed);
    }
    index
  }
}

/// The circles locked to change: the index is made again once let go.
struct Write<'a> {
  circles: std::sync::RwLockWriteGuard<'a, HashMap<String, CircleData>>,
  index: &'a RwLock<ServeIndex>,
  /// the index made again: false for a change that does not touch it
  reindex: bool,
}

impl std::ops::Deref for Write<'_> {
  type Target = HashMap<String, CircleData>;
  fn deref(&self) -> &Self::Target {
    &self.circles
  }
}

impl std::ops::DerefMut for Write<'_> {
  fn deref_mut(&mut self) -> &mut Self::Target {
    &mut self.circles
  }
}

impl Drop for Write<'_> {
  fn drop(&mut self) {
    if !self.reindex {
      return;
    }
    // made while the circles are still locked: no change missed, nor two
    // indexes made at once out of order
    let index = ServeIndex::of(&self.circles);
    *self.index.write().unwrap_or_else(|e| e.into_inner()) = index;
  }
}

fn now_rfc3339() -> String {
  chrono::Utc::now().to_rfc3339()
}

impl CircleStore {
  /// The circles in `dir`, those readable.
  pub fn open(dir: &Path) -> Self {
    let mut circles = HashMap::new();
    if let Ok(list) = std::fs::read_dir(dir) {
      for entry in list.flatten() {
        if let Some(data) = load_circle(&entry.path()) {
          circles.insert(data.state.id.clone(), data);
        }
      }
    }
    Self {
      dir: dir.to_path_buf(),
      index: RwLock::new(ServeIndex::of(&circles)),
      saving: std::sync::Mutex::new(()),
      circles: RwLock::new(circles),
    }
  }

  /// to change the circles: one at a time; the index follows
  fn lock(&self) -> Write<'_> {
    Write {
      circles: self.circles.write().unwrap_or_else(|e| e.into_inner()),
      index: &self.index,
      reindex: true,
    }
  }

  /// to change what the index does not hold (or set `reindex` once known)
  fn lock_unindexed(&self) -> Write<'_> {
    Write {
      circles: self.circles.write().unwrap_or_else(|e| e.into_inner()),
      index: &self.index,
      reindex: false,
    }
  }

  /// to read them: searches and the checks of downloads at once
  fn read(&self) -> std::sync::RwLockReadGuard<'_, HashMap<String, CircleData>> {
    self.circles.read().unwrap_or_else(|e| e.into_inner())
  }

  fn circle_dir(&self, id: &str) -> PathBuf {
    self.dir.join(id)
  }

  pub fn is_empty(&self) -> bool {
    self.read().is_empty()
  }

  pub fn ids(&self) -> Vec<String> {
    self.read().keys().cloned().collect()
  }

  pub fn list(&self) -> Vec<CircleInfo> {
    let mut list: Vec<CircleInfo> = self.read().values().map(|c| c.info()).collect();
    list.sort_by_key(|c| c.name.to_lowercase());
    list
  }

  pub fn info(&self, id: &str) -> Option<CircleInfo> {
    self.read().get(id).map(|c| c.info())
  }

  fn save_state(&self, state: &CircleState) -> Result<()> {
    let dir = self.circle_dir(&state.id);
    std::fs::create_dir_all(dir.join("catalogs")).map_err(err)?;
    let bytes = serde_json::to_vec_pretty(state).map_err(err)?;
    crate::atomic::write_atomic_private(&dir.join("circle.json"), &bytes)
      .map_err(err)
  }

  fn save_catalog(&self, circle: &str, author: &str, signed: &SignedCatalog) {
    let path = self
      .circle_dir(circle)
      .join("catalogs")
      .join(format!("{author}.json"));
    let res = serde_json::to_vec(signed)
      .map_err(err)
      .and_then(|b| crate::atomic::write_atomic(&path, &b).map_err(err));
    if let Err(e) = res {
      crate::storage::log_error(format!("Error on [circle save]: {e}"));
    }
  }

  /// A new circle, made by this device.
  pub fn create(
    &self,
    name: &str,
    description: &str,
    profile: Profile,
  ) -> Result<CircleInfo> {
    let name = clean(name, MAX_NAME_CHARS);
    if name.is_empty() {
      return Err("A circle needs a name".into());
    }
    let circle = SecretKey::generate();
    let author = SecretKey::generate();
    let state = CircleState {
      id: circle.public().to_string(),
      name: name.clone(),
      description: clean(description, MAX_DESCRIPTION_CHARS),
      creator: author.public().to_string(),
      author_secret: hex(&author.to_bytes()),
      circle_secret: Some(hex(&circle.to_bytes())),
      joined_at: chrono::Utc::now().timestamp(),
      peers: vec![],
      viewed_at: None,
    };
    self.save_state(&state)?;
    let id = state.id.clone();
    let meta = CircleMeta {
      name,
      description: state.description.clone(),
      blocked: vec![],
    };
    self.lock().insert(
      id.clone(),
      CircleData {
        state,
        catalogs: HashMap::new(),
        nodes: HashMap::new(),
        seen: HashMap::new(),
      },
    );
    self.write_mine(&id, |body| {
      body.profile = profile;
      body.meta = Some(meta);
    })?;
    self.info(&id).ok_or_else(|| "No such circle".into())
  }

  /// Join by an invite: none of its catalogs yet, to sync.
  pub fn join(&self, invite: &Invite, profile: Profile) -> Result<CircleInfo> {
    if let Some(info) = self.info(&invite.circle) {
      // a member invite given to one who could only read: now a member
      let upgrade = invite.secret.is_some() && info.read_only;
      if !upgrade {
        // joined already: the inviters of this invite to sync with too
        self.add_peers(&invite.circle, &invite.peers)?;
        return Ok(info);
      }
    }
    let existing = self.read().get(&invite.circle).map(|c| c.state.clone());
    let author = existing
      .as_ref()
      .and_then(|s| s.author())
      .unwrap_or_else(SecretKey::generate);
    let state = CircleState {
      id: invite.circle.clone(),
      name: clean(&invite.name, MAX_NAME_CHARS),
      description: String::new(),
      creator: invite.creator.clone(),
      author_secret: hex(&author.to_bytes()),
      circle_secret: invite.secret.clone(),
      joined_at: chrono::Utc::now().timestamp(),
      peers: invite.peers.clone(),
      viewed_at: None,
    };
    let id = state.id.clone();
    {
      let mut circles = self.lock();
      // joined again: what was seen, and looked at, kept
      let (catalogs, nodes, seen, viewed_at) = circles
        .remove(&id)
        .map(|c| (c.catalogs, c.nodes, c.seen, c.state.viewed_at))
        .unwrap_or_default();
      let state = CircleState { viewed_at, ..state };
      self.save_state(&state)?;
      circles.insert(
        id.clone(),
        CircleData {
          state,
          catalogs,
          nodes,
          seen,
        },
      );
    }
    if invite.secret.is_some() {
      self.write_mine(&id, |body| body.profile = profile)?;
    }
    self.info(&id).ok_or_else(|| "No such circle".into())
  }

  /// Nodes to sync with added to a circle's, the new ones first; kept.
  fn add_peers(&self, id: &str, peers: &[EndpointAddr]) -> Result<()> {
    let state = {
      let mut circles = self.lock();
      let Some(data) = circles.get_mut(id) else {
        return Ok(());
      };
      let mut seen = HashSet::new();
      let merged: Vec<EndpointAddr> = peers
        .iter()
        .chain(data.state.peers.iter())
        .filter(|p| seen.insert(p.id))
        .take(MAX_INVITE_PEERS)
        .cloned()
        .collect();
      if merged == data.state.peers {
        return Ok(());
      }
      data.state.peers = merged;
      data.state.clone()
    };
    self.save_state(&state)
  }

  /// An invite to give: a member one (to publish) or a read-only one.
  pub fn invite(
    &self,
    id: &str,
    read_only: bool,
    peers: Vec<EndpointAddr>,
  ) -> Result<String> {
    let circles = self.read();
    let data = circles.get(id).ok_or("No such circle")?;
    if !read_only && !data.state.writable() {
      return Err("Only members who publish can invite members".into());
    }
    let info = data.info();
    Invite {
      v: FORMAT_VERSION,
      circle: id.to_string(),
      name: info.name,
      creator: data.state.creator.clone(),
      secret: if read_only {
        None
      } else {
        data.state.circle_secret.clone()
      },
      peers,
    }
    .encode()
  }

  /// This device's catalog told as gone: no book, no node, `left`; to sync
  /// before leaving, for the members to count it out.
  pub fn mark_left(&self, id: &str) -> Result<()> {
    self.write_mine(id, |b| {
      b.books.clear();
      b.profile.node_ids.clear();
      b.left = true;
    })
  }

  /// Leave: this device's catalog emptied (and synced by the caller
  /// before), then all forgotten.
  pub fn leave(&self, id: &str) -> Result<()> {
    // a circle id only, never a path: `..` or `/x` would reach other dirs
    if PublicKey::from_str(id)
      .ok()
      .map(|k| k.to_string())
      .as_deref()
      != Some(id)
    {
      return Err("No such circle".into());
    }
    self.lock().remove(id);
    let dir = self.circle_dir(id);
    if dir.exists() {
      std::fs::remove_dir_all(dir).map_err(err)?;
    }
    Ok(())
  }

  /// This device's catalog changed by `change`, signed anew, saved.
  pub fn write_mine(
    &self,
    id: &str,
    change: impl FnOnce(&mut CatalogBody),
  ) -> Result<()> {
    let mut circles = self.lock();
    let data = circles.get_mut(id).ok_or("No such circle")?;
    let circle = data
      .state
      .circle_secret
      .as_deref()
      .and_then(key_of)
      .ok_or("This circle is read only for you")?;
    let author = data.state.author().ok_or("No author key")?;
    let author_id = author.public().to_string();
    let mut body = data
      .catalogs
      .get(&author_id)
      .map(|(_, b)| b.clone())
      .unwrap_or(CatalogBody {
        version: FORMAT_VERSION,
        circle: id.to_string(),
        author: author_id.clone(),
        seq: 0,
        updated_at: String::new(),
        profile: Profile::default(),
        meta: None,
        books: vec![],
        left: false,
      });
    let prev = body.seq;
    // written by this device: in the circle, whatever a crash left
    body.left = false;
    change(&mut body);
    if body.books.len() > MAX_ENTRIES {
      return Err(format!("At most {MAX_ENTRIES} books in a circle"));
    }
    // never back, even with the local state lost: the time
    let millis = chrono::Utc::now().timestamp_millis().max(0) as u64;
    body.seq = millis.max(prev + 1);
    body.updated_at = now_rfc3339();
    let signed = SignedCatalog::sign(&body, &author, &circle)?;
    let body = signed.verify(id)?;
    self.save_catalog(id, &author_id, &signed);
    data.catalogs.insert(author_id, (signed, body));
    Ok(())
  }

  /// Books published by this device in the circle: those new added, the
  /// same file replacing its entry.
  pub fn publish(&self, id: &str, entries: Vec<BookEntry>) -> Result<usize> {
    let entries: Vec<BookEntry> =
      entries.iter().filter_map(BookEntry::checked).collect();
    let count = entries.len();
    self.write_mine(id, |body| {
      for entry in entries {
        body.books.retain(|b| b.hash != entry.hash);
        body.books.push(entry);
      }
    })?;
    Ok(count)
  }

  pub fn unpublish(&self, id: &str, hashes: &[String]) -> Result<()> {
    self.write_mine(id, |body| body.books.retain(|b| !hashes.contains(&b.hash)))
  }

  /// This device's name and node id in its profiles, where they changed.
  pub fn refresh_profiles(&self, profile: &Profile) {
    for id in self.ids() {
      let stale = {
        let circles = self.read();
        circles.get(&id).is_some_and(|c| {
          c.state.writable()
            && c
              .catalogs
              .get(&c.state.author_id())
              .is_none_or(|(_, b)| &b.profile != profile)
        })
      };
      if stale {
        let profile = profile.clone();
        let _ = self.write_mine(&id, |b| b.profile = profile);
      }
    }
  }

  /// The books this device publishes, as `<circle>/<hash>`: those kept
  pub fn my_keys(&self) -> HashSet<String> {
    let circles = self.read();
    circles
      .values()
      .filter_map(|c| {
        let (_, b) = c.catalogs.get(&c.state.author_id())?;
        Some(
          b.books
            .iter()
            .flat_map(hashes_of)
            .map(|h| format!("{}/{h}", c.state.id)),
        )
      })
      .flatten()
      .collect()
  }

  pub fn writable(&self, id: &str) -> bool {
    self.read().get(id).is_some_and(|c| c.state.writable())
  }

  /// What this device has of a circle: author → seq
  pub fn summary(&self, id: &str) -> Option<HashMap<String, u64>> {
    let circles = self.read();
    let data = circles.get(id)?;
    Some(
      data
        .catalogs
        .iter()
        .map(|(a, (_, b))| (a.clone(), b.seq))
        .collect(),
    )
  }

  /// The catalogs newer than the peer has
  pub fn newer_than(
    &self,
    id: &str,
    have: &HashMap<String, u64>,
  ) -> Vec<SignedCatalog> {
    let circles = self.read();
    let Some(data) = circles.get(id) else {
      return vec![];
    };
    data
      .catalogs
      .iter()
      .filter(|(a, (_, b))| have.get(*a).is_none_or(|seq| *seq < b.seq))
      .map(|(_, (s, _))| s.clone())
      .collect()
  }

  /// Catalogs got from a peer: those valid and newer kept. How many.
  pub fn accept(&self, id: &str, catalogs: Vec<SignedCatalog>) -> usize {
    // verified unlocked: the slow part, searches and serving not held up
    let verified: Vec<(SignedCatalog, CatalogBody)> = catalogs
      .into_iter()
      .filter_map(|signed| signed.verify(id).ok().map(|body| (signed, body)))
      .collect();
    if verified.is_empty() {
      return 0;
    }
    // then all in at once: one index made, the files written unlocked
    let mut authors = Vec::new();
    let (mut nodes, mut seen) = (false, false);
    {
      let mut circles = self.lock_unindexed();
      let Some(data) = circles.get_mut(id) else {
        return 0;
      };
      for (signed, body) in verified {
        let newer = data
          .catalogs
          .get(&body.author)
          .is_none_or(|(_, b)| b.seq < body.seq);
        // our own catalog is ours to write: not one come back older or
        // forged elsewhere (it would need our author key anyway)
        if newer {
          nodes |= data.note_nodes(&body);
          authors.push((body.author.clone(), body.seq));
          data.catalogs.insert(body.author.clone(), (signed, body));
        }
      }
      if !authors.is_empty() {
        seen = data.note_seen(chrono::Utc::now().timestamp_millis());
        circles.reindex = true;
      }
    }
    let changed = authors.len();
    if changed > 0 {
      self.persist(id, &authors, nodes, seen);
    }
    changed
  }

  /// The catalogs got (author, seq), the nodes and books seen, written:
  /// as they are now, a catalog only if still the one in memory, so two
  /// syncs at once never leave an older one on disk.
  fn persist(&self, id: &str, authors: &[(String, u64)], nodes: bool, seen: bool) {
    let _saving = self.saving.lock().unwrap_or_else(|e| e.into_inner());
    let (catalogs, nodes, seen) = {
      let circles = self.read();
      let Some(data) = circles.get(id) else {
        return;
      };
      let catalogs: Vec<(String, Vec<u8>)> = authors
        .iter()
        .filter_map(|(author, seq)| {
          let (signed, body) = data.catalogs.get(author)?;
          (body.seq == *seq)
            .then(|| serde_json::to_vec(signed).ok())
            .flatten()
            .map(|bytes| (author.clone(), bytes))
        })
        .collect();
      let nodes = nodes
        .then(|| serde_json::to_vec(&data.nodes).ok())
        .flatten();
      let seen = seen.then(|| serde_json::to_vec(&data.seen).ok()).flatten();
      (catalogs, nodes, seen)
    };
    let dir = self.circle_dir(id);
    let mut files: Vec<(PathBuf, Vec<u8>)> = catalogs
      .into_iter()
      .map(|(author, bytes)| {
        (dir.join("catalogs").join(format!("{author}.json")), bytes)
      })
      .collect();
    files.extend(nodes.map(|b| (dir.join("nodes.json"), b)));
    files.extend(seen.map(|b| (dir.join("seen.json"), b)));
    for (path, bytes) in files {
      if let Err(e) = crate::atomic::write_atomic(&path, &bytes) {
        crate::storage::log_error(format!("Error on [circle save]: {e}"));
      }
    }
  }

  /// The circles looked at by the user now: their books no longer new.
  pub fn viewed(&self, ids: &[String]) {
    let now = chrono::Utc::now().timestamp_millis();
    // not what the index holds: not made again
    let states: Vec<CircleState> = {
      let mut circles = self.lock_unindexed();
      ids
        .iter()
        .filter_map(|id| {
          let data = circles.get_mut(id)?;
          data.state.viewed_at = Some(now);
          Some(data.state.clone())
        })
        .collect()
    };
    for state in states {
      if let Err(e) = self.save_state(&state) {
        crate::storage::log_error(format!("Error on [circle viewed]: {e}"));
      }
    }
  }

  /// The nodes to sync with: the members' and the inviter's, not this one.
  pub fn peers(&self, id: &str, me: &str) -> Vec<EndpointAddr> {
    let circles = self.read();
    let Some(data) = circles.get(id) else {
      return vec![];
    };
    let mut seen = HashSet::new();
    let mut peers = Vec::new();
    for addr in &data.state.peers {
      if addr.id.to_string() != me && seen.insert(addr.id) {
        peers.push(addr.clone());
      }
    }
    for body in data.members() {
      for node in &body.profile.node_ids {
        if let Ok(key) = PublicKey::from_str(node)
          && node != me
          && seen.insert(key)
        {
          peers.push(EndpointAddr::new(key));
        }
      }
    }
    peers
  }

  /// The entry of a book in a circle, and the nodes holding it (members
  /// not removed, this one left out).
  pub fn holders(
    &self,
    id: &str,
    hash: &str,
    me: &str,
  ) -> Option<(BookEntry, Vec<String>)> {
    let circles = self.read();
    let data = circles.get(id)?;
    let found: Vec<(&CatalogBody, &BookEntry)> = data
      .members()
      .filter_map(|body| Some((body, body.books.iter().find(|b| b.hash == hash)?)))
      .collect();
    let mut entry = data.pick(&found)?.clone();
    // its size is the hash's, unknown before it comes: the largest any
    // holder tells, not one too small to get it from the others
    entry.size = found
      .iter()
      .map(|(_, e)| e.size)
      .max()
      .unwrap_or(entry.size)
      .min(manifest::MAX_BOOK_BYTES);
    let nodes = found
      .iter()
      .flat_map(|(body, _)| body.profile.node_ids.iter())
      .filter(|n| *n != me)
      .cloned()
      .collect();
    Some((entry, nodes))
  }

  /// The formats and languages of the books of the circles (or one).
  pub fn facets(&self, circle: Option<&str>) -> Facets {
    let circles = self.read();
    let mut formats = std::collections::BTreeSet::new();
    let mut langs = std::collections::BTreeSet::new();
    for data in circles.values() {
      if circle.is_some_and(|c| c != data.state.id) {
        continue;
      }
      for entry in data.members().flat_map(|b| b.books.iter()) {
        if let Some(f) = entry.format.as_deref().map(format_of)
          && !f.is_empty()
        {
          formats.insert(f);
        }
        if let Some(l) = entry.lang.as_deref().and_then(lang_of) {
          langs.insert(l);
        }
      }
    }
    Facets {
      formats: formats.into_iter().collect(),
      langs: langs.into_iter().collect(),
    }
  }

  /// Books matching all the words of `query` in title, authors or file
  /// name, and the filters; all, if none. One result per circle and file.
  pub fn search(
    &self,
    query: &str,
    circle: Option<&str>,
    filters: &Filters,
  ) -> Vec<CircleBook> {
    let words: Vec<String> =
      query.split_whitespace().map(|w| w.to_lowercase()).collect();
    let circles = self.read();
    let mut found: Vec<CircleBook> = Vec::new();
    for data in circles.values() {
      if circle.is_some_and(|c| c != data.state.id) {
        continue;
      }
      let info = data.info();
      // a book by its hash: all its holders, found if any's entry matches
      let mut by_hash: HashMap<&str, Vec<(&CatalogBody, &BookEntry)>> =
        HashMap::new();
      let mut matched: HashSet<&str> = HashSet::new();
      let mine: HashSet<&str> = data
        .catalogs
        .get(&info.author)
        .map(|(_, b)| b.books.iter().map(|e| e.hash.as_str()).collect())
        .unwrap_or_default();
      for body in data.members() {
        for entry in &body.books {
          by_hash.entry(&entry.hash).or_default().push((body, entry));
          if matched.contains(entry.hash.as_str()) || !filters.allows(entry) {
            continue;
          }
          if filters.new_only
            && !data.is_new(&entry.hash, mine.contains(entry.hash.as_str()))
          {
            continue;
          }
          if words.iter().all(|w| entry.text.contains(w.as_str())) {
            matched.insert(&entry.hash);
          }
        }
      }
      for hash in matched {
        let all = &by_hash[hash];
        let Some(entry) = data.pick(all) else {
          continue;
        };
        let mut holders: Vec<Holder> = all
          .iter()
          .map(|(body, _)| Holder {
            author: body.author.clone(),
            name: body.profile.name.clone(),
            node_ids: body.profile.node_ids.clone(),
          })
          .collect();
        holders.sort_by(|a, b| a.author.cmp(&b.author));
        found.push(CircleBook {
          circle: data.state.id.clone(),
          circle_name: info.name.clone(),
          entry: entry.clone(),
          holders,
          mine: mine.contains(hash),
          new: data.is_new(hash, mine.contains(hash)),
        });
      }
    }
    found.sort_by(|a, b| {
      a.entry
        .title
        .to_lowercase()
        .cmp(&b.entry.title.to_lowercase())
        .then(a.circle.cmp(&b.circle))
        .then(a.entry.hash.cmp(&b.entry.hash))
    });
    found.truncate(MAX_RESULTS);
    found
  }
}

/// the blobs of an entry: the book, its cover
fn hashes_of(entry: &BookEntry) -> Vec<String> {
  let mut hashes = vec![entry.hash.clone()];
  hashes.extend(entry.cover.clone());
  hashes
}

/// A member of a circle, as listed
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberInfo {
  pub author: String,
  pub name: Option<String>,
  pub node_ids: Vec<String>,
  pub books: usize,
  /// removed by the creator
  pub blocked: bool,
  /// this device
  pub me: bool,
  pub creator: bool,
}

impl CircleStore {
  /// The members whose catalogs are known, those removed too.
  pub fn members(&self, id: &str) -> Vec<MemberInfo> {
    let circles = self.read();
    let Some(data) = circles.get(id) else {
      return vec![];
    };
    let blocked = data.blocked();
    let me = data.state.author_id();
    let mut list: Vec<MemberInfo> = data
      .catalogs
      .values()
      .filter(|(_, b)| !b.left)
      .map(|(_, b)| MemberInfo {
        author: b.author.clone(),
        name: b.profile.name.clone(),
        node_ids: b.profile.node_ids.clone(),
        books: b.books.len(),
        blocked: blocked.contains(b.author.as_str()),
        me: b.author == me,
        creator: b.author == data.state.creator,
      })
      .collect();
    list.sort_by(|a, b| {
      (b.creator, &a.name, &a.author).cmp(&(a.creator, &b.name, &b.author))
    });
    list
  }

  /// A member removed (or let back) by the creator: its entries not shown,
  /// its nodes not served, by the members' apps.
  pub fn block(&self, id: &str, author: &str, blocked: bool) -> Result<()> {
    {
      let circles = self.read();
      let data = circles.get(id).ok_or("No such circle")?;
      if data.state.creator != data.state.author_id() {
        return Err("Only the creator of the circle can remove members".into());
      }
      if author == data.state.creator {
        return Err("The creator cannot be removed".into());
      }
    }
    PublicKey::from_str(author).map_err(|_| "Not a member")?;
    self.write_mine(id, |body| {
      let meta = body.meta.get_or_insert_with(CircleMeta::default);
      meta.blocked.retain(|a| a != author);
      if blocked {
        meta.blocked.push(author.to_string());
      }
    })
  }

  /// A new circle in place of one whose removed members must lose it for
  /// good: same name and description, this device's books in it, no
  /// member yet (to invite anew). The caller leaves the old one.
  pub fn rebuild(&self, id: &str, profile: Profile) -> Result<CircleInfo> {
    let (info, books) = {
      let circles = self.read();
      let data = circles.get(id).ok_or("No such circle")?;
      if data.state.creator != data.state.author_id() {
        return Err("Only the creator of the circle can rebuild it".into());
      }
      let books = data
        .catalogs
        .get(&data.state.author_id())
        .map(|(_, b)| b.books.clone())
        .unwrap_or_default();
      (data.info(), books)
    };
    let made = self.create(&info.name, &info.description, profile)?;
    self.write_mine(&made.id, |body| body.books = books)?;
    self.info(&made.id).ok_or_else(|| "No such circle".into())
  }

  /// A node may get a blob this device publishes: in a circle where it is
  /// published, the node is a member's (by its profile, or by having synced
  /// the circle, which needs its id), and not a removed member's.
  pub fn may_get(
    &self,
    hash: &str,
    node: &str,
    synced: &HashMap<String, HashSet<String>>,
  ) -> bool {
    let index = self.index.read().unwrap_or_else(|e| e.into_inner());
    let Some(ids) = index.published.get(hash) else {
      return false;
    };
    ids.iter().any(|id| {
      let has = |nodes: &HashMap<String, HashSet<String>>| {
        nodes.get(id).is_some_and(|n| n.contains(node))
      };
      !has(&index.removed)
        && (has(&index.members) || synced.get(id).is_some_and(|s| s.contains(node)))
    })
  }
}

fn load_circle(dir: &Path) -> Option<CircleData> {
  let bytes = std::fs::read(dir.join("circle.json")).ok()?;
  let state: CircleState = serde_json::from_slice(&bytes).ok()?;
  PublicKey::from_str(&state.id).ok()?;
  let mut catalogs = HashMap::new();
  if let Ok(list) = std::fs::read_dir(dir.join("catalogs")) {
    for entry in list.flatten() {
      let Ok(bytes) = std::fs::read(entry.path()) else {
        continue;
      };
      let Ok(signed) = serde_json::from_slice::<SignedCatalog>(&bytes) else {
        continue;
      };
      if let Ok(body) = signed.verify(&state.id) {
        catalogs.insert(body.author.clone(), (signed, body));
      }
    }
  }
  let nodes = std::fs::read(dir.join("nodes.json"))
    .ok()
    .and_then(|b| serde_json::from_slice(&b).ok())
    .unwrap_or_default();
  // none kept yet (an older version): the books there not new
  let seen: Option<HashMap<String, i64>> = std::fs::read(dir.join("seen.json"))
    .ok()
    .and_then(|b| serde_json::from_slice(&b).ok());
  let fresh = seen.is_none();
  let mut data = CircleData {
    state,
    catalogs,
    nodes,
    seen: seen.unwrap_or_default(),
  };
  let bodies: Vec<CatalogBody> =
    data.catalogs.values().map(|(_, b)| b.clone()).collect();
  for body in &bodies {
    data.note_nodes(body);
  }
  if fresh {
    data.note_seen(0);
  }
  Some(data)
}

// --- syncing ---

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum SyncMessage {
  /// the circle, and what the asker has of it
  Hello {
    circle: String,
    have: HashMap<String, u64>,
    /// takes the catalogs in batches (`more`); not told by the first
    /// version, which takes one frame
    #[serde(default)]
    batches: bool,
    /// reads frames deflated; not told by older versions
    #[serde(default)]
    deflate: bool,
  },
  /// not a circle of this node's
  Unknown,
  /// the catalogs newer than the asker has, and what this node has
  Reply {
    catalogs: Vec<SignedCatalog>,
    /// in the first frame only
    #[serde(default)]
    have: HashMap<String, u64>,
    /// another frame of them follows
    #[serde(default)]
    more: bool,
    /// takes the push in batches too
    #[serde(default)]
    batches: bool,
    /// reads the push deflated
    #[serde(default)]
    deflate: bool,
  },
  /// the catalogs newer than the answerer has
  Push {
    catalogs: Vec<SignedCatalog>,
    #[serde(default)]
    more: bool,
  },
}

/// Catalogs in batches of about `most` bytes, a bigger one alone; one
/// batch, empty, if none.
fn batches(catalogs: Vec<SignedCatalog>, most: usize) -> Vec<Vec<SignedCatalog>> {
  let mut out: Vec<Vec<SignedCatalog>> = vec![vec![]];
  let mut size = 0;
  for c in catalogs {
    // its JSON: the payload, escaped, and the signatures
    let bytes = c.payload.len() + c.payload.len() / 8 + 300;
    if size + bytes > most && out.last().is_some_and(|b| !b.is_empty()) {
      out.push(vec![]);
      size = 0;
    }
    size += bytes;
    if let Some(last) = out.last_mut() {
      last.push(c);
    }
  }
  out
}

/// A message in a frame, deflated if the peer reads that and it is
/// smaller so.
async fn write_frame(
  send: &mut SendStream,
  msg: &SyncMessage,
  deflate: bool,
) -> Result<()> {
  let bytes = serde_json::to_vec(msg).map_err(err)?;
  if bytes.len() > MAX_FRAME {
    return Err("Catalog too big".into());
  }
  let (bytes, flag) = if deflate && bytes.len() >= DEFLATE_FROM {
    // megabytes deflated: not on the async threads
    tokio::task::spawn_blocking(move || match deflated(&bytes) {
      Some(small) if small.len() < bytes.len() => (small, DEFLATED),
      _ => (bytes, 0),
    })
    .await
    .map_err(err)?
  } else {
    (bytes, 0)
  };
  let len = bytes.len() as u32 | flag;
  send.write_all(&len.to_be_bytes()).await.map_err(err)?;
  send.write_all(&bytes).await.map_err(err)
}

fn deflated(bytes: &[u8]) -> Option<Vec<u8>> {
  use std::io::Write;
  let mut enc = flate2::write::DeflateEncoder::new(
    Vec::with_capacity(bytes.len() / 4),
    flate2::Compression::default(),
  );
  enc.write_all(bytes).ok()?;
  enc.finish().ok()
}

/// Bytes deflated, inflated to `most` bytes at most: a small frame
/// inflating to gigabytes refused, not taken.
fn inflated(bytes: &[u8], most: usize) -> Result<Vec<u8>> {
  use std::io::Read;
  // grown as it inflates: not the most a frame may be, at once
  let mut out = Vec::with_capacity((bytes.len() * 2).min(most).min(1 << 20));
  flate2::read::DeflateDecoder::new(bytes)
    .take(most as u64 + 1)
    .read_to_end(&mut out)
    .map_err(err)?;
  if out.len() > most {
    return Err("Catalog too big".into());
  }
  Ok(out)
}

/// A message of at most `most` bytes, its room grown as its bytes come:
/// not taken at once for a length told by anyone.
async fn read_frame(recv: &mut RecvStream, most: usize) -> Result<SyncMessage> {
  const CHUNK: usize = 64 * 1024;
  let mut len = [0u8; 4];
  recv.read_exact(&mut len).await.map_err(err)?;
  let len = u32::from_be_bytes(len);
  let deflate = len & DEFLATED != 0;
  let len = (len & !DEFLATED) as usize;
  if len > most {
    return Err("Catalog too big".into());
  }
  let mut bytes = Vec::with_capacity(len.min(CHUNK));
  let mut chunk = vec![0u8; CHUNK.min(len.max(1))];
  while bytes.len() < len {
    let want = (len - bytes.len()).min(chunk.len());
    let n = recv
      .read(&mut chunk[..want])
      .await
      .map_err(err)?
      .ok_or("The sync stopped short")?;
    bytes.extend_from_slice(&chunk[..n]);
  }
  if deflate {
    bytes = tokio::task::spawn_blocking(move || inflated(&bytes, most))
      .await
      .map_err(err)??;
  }
  serde_json::from_slice(&bytes).map_err(err)
}

/// The next frame of a sync, in time.
async fn read_next(recv: &mut RecvStream) -> Result<SyncMessage> {
  tokio::time::timeout(FRAME_WAIT, read_frame(recv, MAX_FRAME))
    .await
    .map_err(|_| "The member is too slow to sync".to_string())?
}

/// Frames of catalogs counted: an empty one telling more follow, or too
/// many, refused (a peer spinning a sync out).
fn check_batch(
  frames: &mut usize,
  catalogs: &[SignedCatalog],
  more: bool,
) -> Result<()> {
  *frames += 1;
  if more && catalogs.is_empty() {
    return Err("Unexpected answer".into());
  }
  if *frames > MAX_BATCHES {
    return Err("Too many frames in a sync".into());
  }
  Ok(())
}

/// the error of a sync with a node not in the circle
pub const NOT_IN_CIRCLE: &str = "Not in the circle";

/// Sync a circle with a node connected: what each lacks, sent. The
/// catalogs got, how many.
pub async fn sync(
  conn: &Connection,
  store: &CircleStore,
  id: &str,
) -> Result<usize> {
  let have = store.summary(id).ok_or("No such circle")?;
  let (mut send, mut recv) = conn.open_bi().await.map_err(err)?;
  write_frame(
    &mut send,
    &SyncMessage::Hello {
      circle: id.to_string(),
      have,
      batches: true,
      deflate: true,
    },
    false,
  )
  .await?;
  let got = match read_next(&mut recv).await? {
    SyncMessage::Reply {
      catalogs,
      have,
      more,
      batches: takes_batches,
      deflate,
    } => {
      let mut frames = 0;
      check_batch(&mut frames, &catalogs, more)?;
      let mut got = store.accept(id, catalogs);
      let mut more = more;
      while more {
        let SyncMessage::Reply {
          catalogs,
          more: next,
          ..
        } = read_next(&mut recv).await?
        else {
          return Err("Unexpected answer".into());
        };
        check_batch(&mut frames, &catalogs, next)?;
        got += store.accept(id, catalogs);
        more = next;
      }
      let push = store.newer_than(id, &have);
      if takes_batches {
        let push = batches(push, BATCH_BYTES);
        let last = push.len() - 1;
        for (i, catalogs) in push.into_iter().enumerate() {
          let more = i < last;
          write_frame(&mut send, &SyncMessage::Push { catalogs, more }, deflate)
            .await?;
        }
      } else {
        // the first version: all in one frame
        let msg = SyncMessage::Push {
          catalogs: push,
          more: false,
        };
        write_frame(&mut send, &msg, false).await?;
      }
      got
    }
    // the peer is not in the circle (any more): closed now, not waited for
    SyncMessage::Unknown => {
      conn.close(0u32.into(), b"unknown");
      return Err(NOT_IN_CIRCLE.into());
    }
    _ => return Err("Unexpected answer".into()),
  };
  send.finish().map_err(err)?;
  // the peer reads the push to its end, then closes
  let _ =
    tokio::time::timeout(std::time::Duration::from_secs(10), conn.closed()).await;
  Ok(got)
}

/// The syncs of others answered; the circles changed told by `changed`
#[derive(Debug, Clone)]
pub struct CircleProtocol {
  store: Arc<CircleStore>,
  changed: mpsc::UnboundedSender<String>,
  /// the nodes that proved to know a circle (its id), by circle
  members: Arc<Mutex<HashMap<String, HashSet<String>>>>,
  /// syncs answered at once
  sessions: Arc<tokio::sync::Semaphore>,
}

/// No circle, nowhere: a stand-in until the store is opened
impl Default for CircleStore {
  fn default() -> Self {
    Self {
      dir: std::env::temp_dir().join("mdsilo-circles-none"),
      circles: RwLock::new(HashMap::new()),
      index: RwLock::new(ServeIndex::default()),
      saving: std::sync::Mutex::new(()),
    }
  }
}

impl std::fmt::Debug for CircleStore {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    f.debug_struct("CircleStore")
      .field("dir", &self.dir)
      .finish()
  }
}

impl CircleProtocol {
  pub fn new(
    store: Arc<CircleStore>,
    members: Arc<Mutex<HashMap<String, HashSet<String>>>>,
  ) -> (Self, mpsc::UnboundedReceiver<String>) {
    let (changed, rx) = mpsc::unbounded_channel();
    // `changed` also given to the node, for its own syncs going on
    (
      Self {
        store,
        changed,
        members,
        sessions: Arc::new(tokio::sync::Semaphore::new(MAX_SESSIONS)),
      },
      rx,
    )
  }
}

impl CircleProtocol {
  /// to tell the circles changed by a sync of this node's
  pub fn notifier(&self) -> mpsc::UnboundedSender<String> {
    self.changed.clone()
  }
}

impl ProtocolHandler for CircleProtocol {
  async fn accept(&self, conn: Connection) -> std::result::Result<(), AcceptError> {
    // a few at once, each for a while: not held open by anyone
    let Ok(_permit) = self.sessions.clone().try_acquire_owned() else {
      conn.close(2u32.into(), b"busy");
      return Ok(());
    };
    let timeout =
      |_| AcceptError::from_err(std::io::Error::other("The sync took too long"));
    tokio::time::timeout(SESSION_WAIT, self.answer(conn))
      .await
      .map_err(timeout)?
  }
}

impl CircleProtocol {
  async fn answer(&self, conn: Connection) -> std::result::Result<(), AcceptError> {
    let peer = conn.remote_id().to_string();
    let io = |e: String| AcceptError::from_err(std::io::Error::other(e));
    let late = |_| io("No hello in time".into());
    let hello = async {
      let (send, mut recv) = conn.accept_bi().await?;
      let msg = read_frame(&mut recv, MAX_HELLO_FRAME).await.map_err(io)?;
      Ok::<_, AcceptError>((send, recv, msg))
    };
    let (mut send, mut recv, msg) = tokio::time::timeout(HELLO_WAIT, hello)
      .await
      .map_err(late)??;
    let SyncMessage::Hello {
      circle,
      have,
      batches: takes_batches,
      deflate,
    } = msg
    else {
      conn.close(1u32.into(), b"bad request");
      return Ok(());
    };
    let Some(mine) = self.store.summary(&circle) else {
      write_frame(&mut send, &SyncMessage::Unknown, false)
        .await
        .map_err(io)?;
      send.finish()?;
      let _ =
        tokio::time::timeout(std::time::Duration::from_secs(5), conn.closed()).await;
      return Ok(());
    };
    if let Ok(mut m) = self.members.lock() {
      m.entry(circle.clone()).or_default().insert(peer);
    }
    let catalogs = self.store.newer_than(&circle, &have);
    // in batches to who takes them; the first version, all in one frame
    let replies = if takes_batches {
      batches(catalogs, BATCH_BYTES)
    } else {
      vec![catalogs]
    };
    let last = replies.len() - 1;
    let mut have = Some(mine);
    for (i, catalogs) in replies.into_iter().enumerate() {
      let msg = SyncMessage::Reply {
        catalogs,
        have: have.take().unwrap_or_default(),
        more: i < last,
        batches: true,
        deflate: true,
      };
      write_frame(&mut send, &msg, deflate).await.map_err(io)?;
    }
    let mut changed = 0;
    let mut frames = 0;
    loop {
      let SyncMessage::Push { catalogs, more } =
        read_next(&mut recv).await.map_err(io)?
      else {
        break;
      };
      check_batch(&mut frames, &catalogs, more).map_err(io)?;
      changed += self.store.accept(&circle, catalogs);
      if !more {
        break;
      }
    }
    if changed > 0 {
      let _ = self.changed.send(circle);
    }
    send.finish()?;
    conn.close(0u32.into(), b"done");
    Ok(())
  }
}

#[cfg(test)]
pub mod tests {
  use super::*;

  pub fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir()
      .join(format!("mdsilo-circle-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
  }

  pub fn entry(hash: &str, title: &str) -> BookEntry {
    BookEntry {
      hash: hash.into(),
      title: title.into(),
      authors: vec!["Herman Melville".into()],
      lang: Some("en".into()),
      format: Some("epub".into()),
      size: 10,
      name: format!("{title}.epub"),
      book_hash: None,
      cover: None,
      published_at: "2026-12-18T10:00:00Z".into(),
      text: String::new(),
    }
  }

  #[test]
  fn filters_books() {
    let mut book = entry(&"a".repeat(64), "A");
    book.lang = Some("en-US".into());
    book.format = Some("EPUB".into());
    let by = |format: &str, lang: &str| Filters {
      format: Some(format.into()),
      lang: Some(lang.into()),
      new_only: false,
    };
    assert!(Filters::default().allows(&book));
    assert!(by("epub", "en").allows(&book));
    assert!(by(" ", "").allows(&book));
    assert!(!by("pdf", "en").allows(&book));
    assert!(!by("epub", "fr").allows(&book));
    book.lang = None;
    assert!(!by("epub", "en").allows(&book));
    assert!(by("epub", "").allows(&book));
    assert_eq!(lang_of("zh_Hant"), Some("zh".into()));
    assert_eq!(lang_of(" "), None);
  }

  fn profile(name: &str) -> Profile {
    Profile {
      name: Some(name.into()),
      node_ids: vec![SecretKey::generate().public().to_string()],
    }
  }

  #[test]
  fn checks_entries() {
    let ok = entry(&"a".repeat(64), "Moby Dick");
    assert!(ok.checked().is_some());
    let bad_hash = BookEntry {
      hash: "xyz".into(),
      ..ok.clone()
    };
    assert!(bad_hash.checked().is_none());
    let not_a_book = BookEntry {
      name: "virus.exe".into(),
      ..ok.clone()
    };
    assert!(not_a_book.checked().is_none());
    let too_big = BookEntry {
      authors: vec!["x".repeat(200); 20],
      ..ok.clone()
    };
    assert!(too_big.checked().is_none());
    let empty = BookEntry {
      title: " ".into(),
      ..ok
    };
    assert!(empty.checked().is_none());
  }

  /// as mdSilo made invites up to 0.8.4
  fn json_invite(invite: &Invite) -> String {
    use base64::Engine;
    let json = serde_json::to_vec(invite).unwrap();
    format!(
      "{INVITE_PREFIX}{}",
      base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json)
    )
  }

  fn invite_with_peer(circle: &SecretKey) -> Invite {
    use iroh::TransportAddr;
    let addrs = [
      TransportAddr::Relay("https://use1-1.relay.n0.iroh.link./".parse().unwrap()),
      TransportAddr::Ip("192.168.1.23:51234".parse().unwrap()),
      TransportAddr::Ip("[2001:db8::1]:51235".parse().unwrap()),
    ];
    Invite {
      v: 1,
      circle: circle.public().to_string(),
      name: "读书 Club".into(),
      creator: SecretKey::generate().public().to_string(),
      secret: Some(hex(&circle.to_bytes())),
      peers: vec![EndpointAddr::from_parts(
        SecretKey::generate().public(),
        addrs,
      )],
    }
  }

  #[test]
  fn reads_invites() {
    use base64::Engine;
    let base64 = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let member = invite_with_peer(&SecretKey::generate());
    let reader = Invite {
      secret: None,
      ..member.clone()
    };
    for invite in [&member, &reader] {
      let text = invite.encode().unwrap();
      assert!(text.starts_with(INVITE_PREFIX));
      // broken over lines by a chat app
      let broken = format!("{}\n{}", &text[..30], &text[30..]);
      assert_eq!(&Invite::decode(&broken).unwrap(), invite);
      // short: less than half of the JSON one
      let json = json_invite(invite);
      println!("invite: {} chars, was {}", text.len(), json.len());
      assert!(text.len() * 2 < json.len());
      // cut, or a character wrong: refused, not another circle
      assert!(Invite::decode(&text[..text.len() - 4]).is_err());
      let at = INVITE_PREFIX.len() + 10;
      let other = if &text[at..=at] == "A" { "B" } else { "A" };
      let wrong = format!("{}{other}{}", &text[..at], &text[at + 1..]);
      assert!(Invite::decode(&wrong).is_err());
    }
    assert!(Invite::decode("mdsilo-circle:").is_err());
    assert!(Invite::decode("mdsilo-circle:nonsense").is_err());
    // the key of another circle: no invite made
    let forged = Invite {
      secret: Some(hex(&SecretKey::generate().to_bytes())),
      ..member.clone()
    };
    assert!(forged.encode().is_err());
    // of a newer format: refused, saying so
    let mut bytes = vec![INVITE_FORMAT + 1, 1, 2, 3];
    bytes.extend(checksum(&bytes));
    let newer = format!("{INVITE_PREFIX}{}", base64.encode(bytes));
    assert!(Invite::decode(&newer).unwrap_err().contains("newer"));
    // of no format there was, or with more after it: not an invite
    let text = member.encode().unwrap();
    let whole = base64.decode(&text[INVITE_PREFIX.len()..]).unwrap();
    let content = &whole[..whole.len() - INVITE_CHECKSUM];
    for content in [vec![0, 1, 2], vec![1, 1, 2], [content, &[0]].concat()] {
      let mut bytes = content;
      bytes.extend(checksum(&bytes));
      let text = format!("{INVITE_PREFIX}{}", base64.encode(bytes));
      assert!(Invite::decode(&text).unwrap_err().contains("not an invite"));
    }
  }

  #[test]
  fn reads_json_invites() {
    let member = invite_with_peer(&SecretKey::generate());
    let reader = Invite {
      secret: None,
      ..member.clone()
    };
    for invite in [&member, &reader] {
      assert_eq!(&Invite::decode(&json_invite(invite)).unwrap(), invite);
    }
    // the key of another circle: refused
    let forged = Invite {
      secret: Some(hex(&SecretKey::generate().to_bytes())),
      ..member.clone()
    };
    assert!(Invite::decode(&json_invite(&forged)).is_err());
    let newer = Invite {
      v: FORMAT_VERSION + 1,
      ..member
    };
    assert!(
      Invite::decode(&json_invite(&newer))
        .unwrap_err()
        .contains("newer")
    );
  }

  #[test]
  fn signs_and_verifies_catalogs() {
    let dir = temp_dir("sign");
    let store = CircleStore::open(&dir);
    let info = store.create("Club", "Books", profile("Ann")).unwrap();
    assert!(info.creator && !info.read_only);
    store
      .publish(&info.id, vec![entry(&"a".repeat(64), "Moby Dick")])
      .unwrap();
    let catalogs = store.newer_than(&info.id, &HashMap::new());
    assert_eq!(catalogs.len(), 1);
    let body = catalogs[0].verify(&info.id).unwrap();
    assert_eq!(body.books.len(), 1);
    assert_eq!(body.meta.as_ref().unwrap().name, "Club");
    // another circle's: refused
    let other = SecretKey::generate().public().to_string();
    assert!(catalogs[0].verify(&other).is_err());
    // changed: refused
    let tampered = SignedCatalog {
      payload: catalogs[0].payload.replace("Moby Dick", "Moby Duck"),
      ..catalogs[0].clone()
    };
    assert!(tampered.verify(&info.id).is_err());
    // signed by an author with no membership of the circle's key
    let mut body2 = body.clone();
    let stranger = SecretKey::generate();
    body2.author = stranger.public().to_string();
    let not_member =
      SignedCatalog::sign(&body2, &stranger, &SecretKey::generate()).unwrap();
    assert!(not_member.verify(&info.id).is_err());
    // kept on disk
    let again = CircleStore::open(&dir);
    assert_eq!(again.list()[0].books, 1);
    std::fs::remove_dir_all(&dir).unwrap();
  }

  #[test]
  fn sends_catalogs_in_batches() {
    let catalog = |n: usize| SignedCatalog {
      payload: "x".repeat(n),
      membership: String::new(),
      sig: String::new(),
    };
    assert_eq!(batches(vec![], 1000), vec![Vec::<SignedCatalog>::new()]);
    let sizes = |b: Vec<Vec<SignedCatalog>>| -> Vec<usize> {
      b.iter().map(|b| b.len()).collect()
    };
    // about 400 bytes each: two a batch of 1000
    let five = (0..5).map(|_| catalog(80)).collect();
    assert_eq!(sizes(batches(five, 1000)), [2, 2, 1]);
    // a bigger one alone, never left out
    let big = vec![catalog(80), catalog(5000), catalog(80)];
    assert_eq!(sizes(batches(big, 1000)), [1, 1, 1]);
    // the first version's messages still read
    let old: SyncMessage =
      serde_json::from_str(r#"{"type":"reply","catalogs":[],"have":{}}"#).unwrap();
    assert!(matches!(
      old,
      SyncMessage::Reply {
        more: false,
        batches: false,
        deflate: false,
        ..
      }
    ));
    let old: SyncMessage =
      serde_json::from_str(r#"{"type":"hello","circle":"c","have":{}}"#).unwrap();
    assert!(matches!(
      old,
      SyncMessage::Hello {
        batches: false,
        deflate: false,
        ..
      }
    ));
  }

  #[test]
  fn refuses_syncs_spun_out() {
    let one = vec![SignedCatalog {
      payload: "{}".into(),
      membership: String::new(),
      sig: String::new(),
    }];
    let mut frames = 0;
    // an empty frame telling more: never sent, refused
    assert!(check_batch(&mut frames, &[], true).is_err());
    // nothing to send: one empty frame, the last
    let mut frames = 0;
    assert!(check_batch(&mut frames, &[], false).is_ok());
    let mut frames = 0;
    for _ in 0..MAX_BATCHES {
      check_batch(&mut frames, &one, true).unwrap();
    }
    assert!(check_batch(&mut frames, &one, false).is_err());
  }

  #[test]
  fn deflates_frames_and_refuses_bombs() {
    // catalogs as they are: entries of books, signed
    let catalog = |n: usize| {
      let books: Vec<BookEntry> = (0..50)
        .map(|i| entry(&format!("{:064x}", n * 100 + i), &format!("Book {n} {i}")))
        .collect();
      SignedCatalog {
        payload: serde_json::to_string(&books).unwrap(),
        membership: "m".repeat(88),
        sig: format!("{n:0>88}"),
      }
    };
    let msg = SyncMessage::Push {
      catalogs: (0..20).map(catalog).collect(),
      more: false,
    };
    let bytes = serde_json::to_vec(&msg).unwrap();
    let small = deflated(&bytes).unwrap();
    // catalogs are JSON much alike: far smaller
    assert!(
      small.len() * 4 < bytes.len(),
      "{} of {}",
      small.len(),
      bytes.len()
    );
    assert_eq!(inflated(&small, bytes.len()).unwrap(), bytes);
    // inflating past the room: refused, not grown
    assert!(inflated(&small, bytes.len() - 1).is_err());
    let bomb = deflated(&vec![b' '; 8 << 20]).unwrap();
    assert!(bomb.len() < 64 << 10);
    assert!(inflated(&bomb, 1 << 20).is_err());
    // not deflate: refused
    assert!(inflated(b"not deflated at all", 1 << 20).is_err());
  }

  #[test]
  fn picks_the_entry_of_a_book_held_by_several() {
    let dirs: Vec<PathBuf> = ["pa", "pb", "pd", "pe", "pr"]
      .iter()
      .map(|n| temp_dir(n))
      .collect();
    let stores: Vec<CircleStore> =
      dirs.iter().map(|d| CircleStore::open(d)).collect();
    let [a, b, d, e, reader] = &stores[..] else {
      unreachable!()
    };
    let info = a.create("Club", "", profile("Ann")).unwrap();
    let member =
      Invite::decode(&a.invite(&info.id, false, vec![]).unwrap()).unwrap();
    let readers =
      Invite::decode(&a.invite(&info.id, true, vec![]).unwrap()).unwrap();
    let hash = "a".repeat(64);
    let moby = BookEntry {
      size: 1000,
      ..entry(&hash, "Moby Dick")
    };
    // two tell the same; one, not the creator, makes up its title and size
    for (store, title, size) in [
      (b, "Moby Dick", 1000),
      (d, "Moby Dick", 1000),
      (e, "Fake", 1),
    ] {
      store.join(&member, profile("M")).unwrap();
      let told = BookEntry {
        title: title.into(),
        name: moby.name.clone(),
        size,
        ..moby.clone()
      };
      store.publish(&info.id, vec![told]).unwrap();
    }
    reader.join(&readers, profile("R")).unwrap();
    for from in [b, d, e] {
      let have = reader.summary(&info.id).unwrap();
      reader.accept(&info.id, from.newer_than(&info.id, &have));
    }
    // the one most tell, found by any's words, with all its holders
    let found = reader.search("fake", None, &Filters::default());
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].entry.title, "Moby Dick");
    assert_eq!(found[0].holders.len(), 3);
    // got with the largest size told, not the one too small
    let (got, nodes) = reader.holders(&info.id, &hash, "").unwrap();
    assert_eq!(got.size, 1000);
    assert_eq!(nodes.len(), 3);
    // the creator's entry before any other
    a.publish(
      &info.id,
      vec![BookEntry {
        title: "Moby-Dick; or, The Whale".into(),
        ..moby
      }],
    )
    .unwrap();
    let have = reader.summary(&info.id).unwrap();
    reader.accept(&info.id, a.newer_than(&info.id, &have));
    let found = reader.search("", None, &Filters::default());
    assert_eq!(found[0].entry.title, "Moby-Dick; or, The Whale");
    for dir in dirs {
      std::fs::remove_dir_all(dir).unwrap();
    }
  }

  #[test]
  fn leaves_by_a_circle_id_only() {
    // all in a dir of the test: a path taken for an id reaches `keep` only
    let root = temp_dir("leave");
    let keep = root.join("keep");
    std::fs::create_dir_all(&keep).unwrap();
    let store = CircleStore::open(&root.join("circles"));
    let abs = keep.to_string_lossy().to_string();
    for bad in ["../keep", "..", abs.as_str(), ""] {
      assert!(store.leave(bad).is_err());
    }
    assert!(keep.exists());
    std::fs::remove_dir_all(&root).unwrap();
  }

  #[test]
  fn keeps_the_latest_catalog_on_disk() {
    let (da, db) = (temp_dir("ka"), temp_dir("kb"));
    let (a, b) = (CircleStore::open(&da), CircleStore::open(&db));
    let info = a.create("Club", "", profile("Ann")).unwrap();
    let id = info.id.clone();
    let member = Invite::decode(&a.invite(&id, false, vec![]).unwrap()).unwrap();
    b.join(&member, profile("Bo")).unwrap();
    let sync = || {
      let have = b.summary(&id).unwrap();
      b.accept(&id, a.newer_than(&id, &have))
    };
    a.publish(&id, vec![entry(&"a".repeat(64), "One")]).unwrap();
    assert_eq!(sync(), 1);
    let old = b.summary(&id).unwrap()[&info.author];
    a.publish(&id, vec![entry(&"b".repeat(64), "Two")]).unwrap();
    assert_eq!(sync(), 1);
    let new = b.summary(&id).unwrap()[&info.author];
    assert!(new > old);
    // a sync slower, writing what it got after a newer one: not written
    b.persist(&id, &[(info.author.clone(), old)], false, false);
    assert_eq!(
      CircleStore::open(&db).summary(&id).unwrap()[&info.author],
      new
    );
    // nothing newer: nothing changed
    assert_eq!(sync(), 0);

    // left, then written again (a crash between): in the circle again
    b.mark_left(&id).unwrap();
    b.publish(&id, vec![entry(&"c".repeat(64), "Three")])
      .unwrap();
    let me = b.info(&id).unwrap().author;
    assert!(!b.read()[&id].catalogs[&me].1.left);
    for d in [da, db] {
      std::fs::remove_dir_all(d).unwrap();
    }
  }

  #[test]
  fn tells_the_books_new_since_looked() {
    let (da, db) = (temp_dir("na"), temp_dir("nb"));
    let (a, b) = (CircleStore::open(&da), CircleStore::open(&db));
    let info = a.create("Club", "", profile("Ann")).unwrap();
    let id = info.id.clone();
    let member = Invite::decode(&a.invite(&id, false, vec![]).unwrap()).unwrap();
    b.join(&member, profile("Bo")).unwrap();
    let sync = || {
      let have = b.summary(&id).unwrap();
      b.accept(&id, a.newer_than(&id, &have));
    };
    let tick = || std::thread::sleep(std::time::Duration::from_millis(5));
    let new_only = Filters {
      new_only: true,
      ..Default::default()
    };
    let new_of = |s: &CircleStore| -> Vec<String> {
      s.search("", None, &Filters::default())
        .into_iter()
        .filter(|b| b.new)
        .map(|b| b.entry.title)
        .collect()
    };

    // never looked at: nothing new, all there when first looked
    a.publish(&id, vec![entry(&"a".repeat(64), "Old")]).unwrap();
    sync();
    assert!(new_of(&b).is_empty());
    assert_eq!(b.info(&id).unwrap().new_books, 0);
    b.viewed(std::slice::from_ref(&id));
    tick();

    // published since: new, and alone under the filter
    a.publish(&id, vec![entry(&"b".repeat(64), "Fresh")])
      .unwrap();
    sync();
    assert_eq!(new_of(&b), ["Fresh"]);
    assert_eq!(b.info(&id).unwrap().new_books, 1);
    let found: Vec<String> = b
      .search("", None, &new_only)
      .into_iter()
      .map(|b| b.entry.title)
      .collect();
    assert_eq!(found, ["Fresh"]);
    // a book of one's own: not new, even published by others since
    b.publish(&id, vec![entry(&"b".repeat(64), "Fresh")])
      .unwrap();
    assert!(new_of(&b).is_empty());
    b.unpublish(&id, &["b".repeat(64)]).unwrap();
    // kept on disk
    assert_eq!(new_of(&CircleStore::open(&db)), ["Fresh"]);

    // looked at again: no longer new, after a restart too
    b.viewed(std::slice::from_ref(&id));
    assert!(new_of(&b).is_empty());
    assert!(new_of(&CircleStore::open(&db)).is_empty());
    // withdrawn, then published again later: new again
    tick();
    a.unpublish(&id, &["b".repeat(64)]).unwrap();
    sync();
    a.publish(&id, vec![entry(&"b".repeat(64), "Fresh")])
      .unwrap();
    sync();
    assert_eq!(new_of(&b), ["Fresh"]);
    // joined again by an invite: what was seen and looked at kept
    b.join(&member, profile("Bo")).unwrap();
    assert_eq!(new_of(&b), ["Fresh"]);

    // a circle of an older version, with nothing kept of what was seen:
    // the books there not new
    std::fs::remove_file(db.join(&id).join("seen.json")).unwrap();
    assert!(new_of(&CircleStore::open(&db)).is_empty());
    for d in [da, db] {
      std::fs::remove_dir_all(d).unwrap();
    }
  }

  #[test]
  fn joins_publishes_and_searches() {
    let (da, db, dc) = (temp_dir("a"), temp_dir("b"), temp_dir("c"));
    let (a, b, c) = (
      CircleStore::open(&da),
      CircleStore::open(&db),
      CircleStore::open(&dc),
    );
    let info = a.create("Club", "", profile("Ann")).unwrap();
    let member =
      Invite::decode(&a.invite(&info.id, false, vec![]).unwrap()).unwrap();
    let reader = Invite::decode(&a.invite(&info.id, true, vec![]).unwrap()).unwrap();
    assert!(reader.secret.is_none());
    b.join(&member, profile("Bo")).unwrap();
    // joined again by an invite of another member: its node to sync with too
    let addr = EndpointAddr::new(SecretKey::generate().public());
    let again = Invite {
      peers: vec![addr.clone()],
      ..member.clone()
    };
    b.join(&again, profile("Bo")).unwrap();
    assert_eq!(b.lock().get(&info.id).unwrap().state.peers, vec![addr]);
    let joined = c.join(&reader, profile("Cy")).unwrap();
    assert!(joined.read_only);
    assert!(
      c.publish(&info.id, vec![entry(&"c".repeat(64), "X")])
        .is_err()
    );
    assert!(c.invite(&info.id, false, vec![]).is_err());

    a.publish(&info.id, vec![entry(&"a".repeat(64), "Moby Dick")])
      .unwrap();
    b.publish(
      &info.id,
      vec![
        entry(&"a".repeat(64), "Moby Dick"),
        entry(&"b".repeat(64), "Billy Budd"),
      ],
    )
    .unwrap();
    // synced by hand: a ↔ c, b ↔ c
    for from in [&a, &b] {
      let have = c.summary(&info.id).unwrap();
      c.accept(&info.id, from.newer_than(&info.id, &have));
    }
    let all = c.search("", None, &Filters::default());
    assert_eq!(all.len(), 2);
    // filtered: by format, by language (its first subtag, any case)
    assert_eq!(
      c.facets(None),
      Facets {
        formats: vec!["epub".into()],
        langs: vec!["en".into()],
      }
    );
    let by = |format: Option<&str>, lang: Option<&str>| Filters {
      format: format.map(Into::into),
      lang: lang.map(Into::into),
      new_only: false,
    };
    assert_eq!(c.search("", None, &by(Some("EPUB"), Some("en"))).len(), 2);
    assert!(c.search("", None, &by(Some("pdf"), None)).is_empty());
    assert!(c.search("", None, &by(None, Some("zh"))).is_empty());
    assert_eq!(c.search("", Some("other"), &by(None, None)).len(), 0);
    assert_eq!(c.facets(Some("other")), Facets::default());
    let moby = c.search("moby melville", Some(&info.id), &Filters::default());
    assert_eq!(moby.len(), 1);
    assert_eq!(moby[0].holders.len(), 2);
    assert!(!moby[0].mine);
    assert_eq!(c.list()[0].members, 2);
    assert_eq!(c.peers(&info.id, "").len(), 2);
    // a member gone: not counted, not listed, not synced with, once told
    let dd = temp_dir("d");
    let d = CircleStore::open(&dd);
    d.join(&member, profile("Di")).unwrap();
    let have = c.summary(&info.id).unwrap();
    c.accept(&info.id, d.newer_than(&info.id, &have));
    assert_eq!(c.list()[0].members, 3);
    d.mark_left(&info.id).unwrap();
    let have = c.summary(&info.id).unwrap();
    c.accept(&info.id, d.newer_than(&info.id, &have));
    assert_eq!(c.list()[0].members, 2);
    assert_eq!(c.members(&info.id).len(), 2);
    assert_eq!(c.peers(&info.id, "").len(), 2);
    // the same seq again: nothing new
    let have = c.summary(&info.id).unwrap();
    assert!(a.newer_than(&info.id, &have).is_empty());

    // removed by the creator: its entries no more shown
    let bo = b.list()[0].author.clone();
    a.write_mine(&info.id, |body| {
      body.meta.as_mut().unwrap().blocked.push(bo.clone());
    })
    .unwrap();
    let have = c.summary(&info.id).unwrap();
    c.accept(&info.id, a.newer_than(&info.id, &have));
    assert_eq!(c.search("", None, &Filters::default()).len(), 1);
    assert_eq!(
      c.search("moby", None, &Filters::default())[0].holders.len(),
      1
    );
    // a member not the creator: its meta not trusted
    b.write_mine(&info.id, |body| {
      body.meta = Some(CircleMeta {
        name: "Taken".into(),
        description: String::new(),
        blocked: vec![],
      });
    })
    .unwrap();
    let have = c.summary(&info.id).unwrap();
    c.accept(&info.id, b.newer_than(&info.id, &have));
    assert_eq!(c.list()[0].name, "Club");

    // what a node may get: a member's, not a removed member's, nor a
    // stranger's unless it synced the circle
    let a_book = "a".repeat(64);
    let c_node = SecretKey::generate().public().to_string();
    let bo_node = b
      .members(&info.id)
      .into_iter()
      .find(|m| m.me)
      .unwrap()
      .node_ids[0]
      .clone();
    let none = HashMap::new();
    assert!(!a.may_get(&a_book, &c_node, &none));
    let synced = HashMap::from([(info.id.clone(), HashSet::from([c_node.clone()]))]);
    assert!(a.may_get(&a_book, &c_node, &synced));
    // B removed: refused even if it synced
    let have = a.summary(&info.id).unwrap();
    a.accept(&info.id, b.newer_than(&info.id, &have));
    let synced_b =
      HashMap::from([(info.id.clone(), HashSet::from([bo_node.clone()]))]);
    assert!(!a.may_get(&a_book, &bo_node, &synced_b));
    // B then tells no node: its old one still refused, after a restart too
    b.write_mine(&info.id, |body| body.profile.node_ids.clear())
      .unwrap();
    let have = a.summary(&info.id).unwrap();
    a.accept(&info.id, b.newer_than(&info.id, &have));
    assert!(!a.may_get(&a_book, &bo_node, &synced_b));
    assert!(!CircleStore::open(&da).may_get(&a_book, &bo_node, &synced_b));
    // not published: not served
    assert!(!a.may_get(&"f".repeat(64), &c_node, &synced));
    let members = a.members(&info.id);
    assert!(members.iter().any(|m| m.blocked && m.author == bo));
    assert!(members[0].creator);
    // only the creator removes
    assert!(b.block(&info.id, &bo, true).is_err());
    a.block(&info.id, &bo, false).unwrap();
    assert!(a.may_get(&a_book, &bo_node, &synced_b));
    // a member, by the nodes its catalog tells: no sync needed
    assert!(!a.may_get(&a_book, &bo_node, &none));
    b.write_mine(&info.id, |body| {
      body.profile.node_ids = vec![bo_node.clone()]
    })
    .unwrap();
    let have = a.summary(&info.id).unwrap();
    a.accept(&info.id, b.newer_than(&info.id, &have));
    assert!(a.may_get(&a_book, &bo_node, &none));

    let rebuilt = a.rebuild(&info.id, profile("Ann")).unwrap();
    assert_ne!(rebuilt.id, info.id);
    assert_eq!(rebuilt.name, "Club");
    assert_eq!(rebuilt.mine, 1);
    assert_eq!(rebuilt.members, 1);

    a.unpublish(&info.id, &["a".repeat(64)]).unwrap();
    // no longer published there: the index follows
    assert!(!a.may_get(&a_book, &bo_node, &synced_b));
    let synced_new =
      HashMap::from([(rebuilt.id.clone(), HashSet::from([c_node.clone()]))]);
    assert!(a.may_get(&a_book, &c_node, &synced_new));
    a.leave(&rebuilt.id).unwrap();
    assert!(!a.may_get(&a_book, &c_node, &synced_new));
    assert!(a.my_keys().is_empty());
    c.leave(&info.id).unwrap();
    assert!(c.is_empty());
    assert!(!dc.join(&info.id).exists());
    for d in [da, db, dc, dd] {
      std::fs::remove_dir_all(d).unwrap();
    }
  }
}
