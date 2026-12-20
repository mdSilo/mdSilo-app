//! The books being shared, kept in `shares.json`: by each, the hashes it
//! lets others get and until when. The blob store holds nothing else to
//! serve, see `Allow`. A share may be got by a few devices only: each
//! counted once, by the node id its connection proves.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// shared for a day, unless told
pub const DEFAULT_EXPIRES_IN: i64 = 24 * 60 * 60;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Share {
  pub id: String,
  /// the hex hash of the collection, its hash seq
  pub root: String,
  /// the hex hashes of the collection: its meta, manifest and files
  pub blobs: Vec<String>,
  pub titles: Vec<String>,
  pub ticket: String,
  /// unix seconds
  pub created_at: i64,
  /// unix seconds; none: until stopped
  pub expires_at: Option<i64>,
  /// sent to this device (its name or id), not given as a code
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub to: Option<String>,
  /// got by at most so many devices; none: by any who has the code
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub max_downloads: Option<u32>,
  /// sent to this node: got by it only, not by another having the code
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub for_node: Option<String>,
  /// the node ids of the devices that got its books (or began to)
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub downloaded_by: Vec<String>,
}

impl Share {
  pub fn is_active(&self, now: i64) -> bool {
    self.expires_at.is_none_or(|at| at > now)
  }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Shares {
  pub list: Vec<Share>,
}

impl Shares {
  /// as saved; none if missing or unreadable
  pub fn load(path: &Path) -> Self {
    std::fs::read(path)
      .ok()
      .and_then(|bytes| serde_json::from_slice(&bytes).ok())
      .unwrap_or_default()
  }

  pub fn save(&self, path: &Path) -> std::io::Result<()> {
    let bytes = serde_json::to_vec_pretty(self).map_err(std::io::Error::other)?;
    crate::atomic::write_atomic(path, &bytes)
  }

  /// Forget the shares expired; their ids.
  pub fn prune(&mut self, now: i64) -> Vec<String> {
    let (active, expired): (Vec<_>, Vec<_>) = std::mem::take(&mut self.list)
      .into_iter()
      .partition(|s| s.is_active(now));
    self.list = active;
    expired.into_iter().map(|s| s.id).collect()
  }

  pub fn remove(&mut self, id: &str) -> Option<Share> {
    let at = self.list.iter().position(|s| s.id == id)?;
    Some(self.list.remove(at))
  }

  pub fn allow(&self, now: i64) -> Allow {
    let mut allow = Allow::default();
    for share in self.list.iter().filter(|s| s.is_active(now)) {
      if share.max_downloads.is_some() || share.for_node.is_some() {
        allow.limited.push(Limited {
          id: share.id.clone(),
          root: share.root.clone(),
          max: share.max_downloads.map_or(usize::MAX, |m| m as usize),
          peers: share.downloaded_by.iter().cloned().collect(),
          for_node: share.for_node.clone(),
        });
        continue;
      }
      allow.roots.insert(share.root.clone());
    }
    allow
  }

  /// A device counted as having got the share: false if already, or no
  /// such share.
  pub fn count(&mut self, id: &str, peer: &str) -> bool {
    let Some(share) = self.list.iter_mut().find(|s| s.id == id) else {
      return false;
    };
    if share.downloaded_by.iter().any(|p| p == peer) {
      return false;
    }
    share.downloaded_by.push(peer.to_string());
    true
  }
}

/// A share got by a few devices only
#[derive(Debug, Clone, PartialEq)]
struct Limited {
  id: String,
  root: String,
  max: usize,
  /// the devices counted, by node id
  peers: HashSet<String>,
  /// the only node that may get it
  for_node: Option<String>,
}

/// What a request for a hash may do
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
  Refused,
  Allowed,
  /// allowed, the device now counted as having got the share
  Counted {
    share: String,
    peer: String,
  },
}

/// What may be got from this node, by hex hash: a share by its code only,
/// the collection of its root (a hash seq) and its children; never a blob
/// of it alone, by a hash known otherwise (e.g. of a book of a circle).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Allow {
  /// of the shares any may get
  roots: HashSet<String>,
  limited: Vec<Limited>,
}

impl Allow {
  /// A request for the hash: the collection of a share any may get.
  pub fn allows(&self, hash: &str, as_blob: bool) -> bool {
    !as_blob && self.roots.contains(hash)
  }

  /// A request for the hash by the node `peer`, of a share any may get, or
  /// of one got by a few devices (or one node) only. There, a device already
  /// counted may get it again (e.g. to go on after a relay stop); another
  /// one only while the share is not used up, and is counted once its
  /// request reaches the files (`files`). The preview (the manifest only) is
  /// not counted.
  pub fn request(
    &mut self,
    hash: &str,
    as_blob: bool,
    files: bool,
    peer: Option<&str>,
  ) -> Verdict {
    if self.allows(hash, as_blob) {
      return Verdict::Allowed;
    }
    let Some(peer) = peer else {
      return Verdict::Refused;
    };
    for share in self.limited.iter_mut() {
      if as_blob
        || share.root != hash
        || share.for_node.as_ref().is_some_and(|n| n != peer)
      {
        continue;
      }
      if share.peers.contains(peer) {
        return Verdict::Allowed;
      }
      if share.peers.len() >= share.max {
        continue;
      }
      if !files {
        return Verdict::Allowed;
      }
      share.peers.insert(peer.to_string());
      return Verdict::Counted {
        share: share.id.clone(),
        peer: peer.to_string(),
      };
    }
    Verdict::Refused
  }

  /// The devices counted by `old` kept, the shares being the same: counted
  /// while the new allowance was being made.
  pub fn keep_counted(&mut self, old: &Allow) {
    let counted: HashMap<&str, &HashSet<String>> = old
      .limited
      .iter()
      .map(|l| (l.id.as_str(), &l.peers))
      .collect();
    for share in self.limited.iter_mut() {
      if let Some(peers) = counted.get(share.id.as_str()) {
        share.peers.extend(peers.iter().cloned());
      }
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn share(id: &str, expires_at: Option<i64>) -> Share {
    Share {
      id: id.into(),
      root: format!("root-{id}"),
      blobs: vec![format!("meta-{id}"), format!("book-{id}")],
      titles: vec![],
      ticket: String::new(),
      created_at: 0,
      expires_at,
      to: None,
      max_downloads: None,
      for_node: None,
      downloaded_by: vec![],
    }
  }

  #[test]
  fn counts_the_devices_of_a_limited_share() {
    let mut shares = Shares {
      list: vec![Share {
        max_downloads: Some(2),
        ..share("a", None)
      }],
    };
    // the manifest is `meta-a` here, the file `book-a`
    let mut allow = shares.allow(0);
    assert!(!allow.allows("root-a", false));
    // no node known: refused
    assert_eq!(allow.request("root-a", false, true, None), Verdict::Refused);
    // a preview is not counted
    assert_eq!(
      allow.request("root-a", false, false, Some("p1")),
      Verdict::Allowed
    );
    // a blob of it alone: never, not even the manifest
    assert_eq!(
      allow.request("meta-a", true, false, Some("p1")),
      Verdict::Refused
    );
    let counted = |p: &str| Verdict::Counted {
      share: "a".into(),
      peer: p.into(),
    };
    assert_eq!(
      allow.request("root-a", false, true, Some("p1")),
      counted("p1")
    );
    // counted once
    assert_eq!(
      allow.request("root-a", false, true, Some("p1")),
      Verdict::Allowed
    );
    // a book's blob asked alone: refused, not counted
    assert_eq!(
      allow.request("book-a", true, false, Some("p2")),
      Verdict::Refused
    );
    assert_eq!(
      allow.request("root-a", false, true, Some("p2")),
      counted("p2")
    );
    // used up: others refused, even a preview; the counted still served
    assert_eq!(
      allow.request("root-a", false, false, Some("p3")),
      Verdict::Refused
    );
    assert_eq!(
      allow.request("root-a", false, true, Some("p2")),
      Verdict::Allowed
    );
    assert_eq!(
      allow.request("other", true, false, Some("p1")),
      Verdict::Refused
    );

    // saved, and kept through a new allowance
    assert!(shares.count("a", "p1"));
    assert!(!shares.count("a", "p1"));
    assert!(!shares.count("b", "p1"));
    let mut fresh = shares.allow(0);
    fresh.keep_counted(&allow);
    assert_eq!(
      fresh.request("root-a", false, true, Some("p3")),
      Verdict::Refused
    );
    assert_eq!(
      fresh.request("root-a", false, true, Some("p2")),
      Verdict::Allowed
    );
    assert!(shares.count("a", "p2"));
    assert_eq!(shares.list[0].downloaded_by, vec!["p1", "p2"]);
  }

  #[test]
  fn a_share_any_may_get_wins() {
    // the same book shared twice, once for one device only
    let mut limited = share("a", None);
    limited.max_downloads = Some(1);
    limited.downloaded_by = vec!["p1".into()];
    let mut open = share("b", None);
    open.blobs = limited.blobs.clone();
    let mut allow = Shares {
      list: vec![limited, open],
    }
    .allow(0);
    // by its own code only
    assert_eq!(
      allow.request("book-a", true, false, Some("p2")),
      Verdict::Refused
    );
    assert_eq!(
      allow.request("root-a", false, true, Some("p2")),
      Verdict::Refused
    );
    // a share expired is not served
    let mut gone = share("c", Some(5));
    gone.max_downloads = Some(3);
    let mut allow = Shares { list: vec![gone] }.allow(10);
    assert_eq!(
      allow.request("root-c", false, true, Some("p1")),
      Verdict::Refused
    );
  }

  #[test]
  fn a_share_sent_to_a_node_is_for_it_only() {
    let mut sent = share("a", None);
    sent.max_downloads = Some(1);
    sent.for_node = Some("p1".into());
    let mut allow = Shares { list: vec![sent] }.allow(0);
    // another node, with the code: not even a preview
    assert_eq!(
      allow.request("root-a", false, false, Some("p2")),
      Verdict::Refused
    );
    assert_eq!(
      allow.request("root-a", false, true, Some("p2")),
      Verdict::Refused
    );
    assert_eq!(
      allow.request("root-a", false, true, Some("p1")),
      Verdict::Counted {
        share: "a".into(),
        peer: "p1".into()
      }
    );
  }

  #[test]
  fn prunes_the_expired() {
    let mut shares = Shares {
      list: vec![
        share("a", Some(100)),
        share("b", None),
        share("c", Some(50)),
      ],
    };
    assert_eq!(shares.prune(100), vec!["a".to_string(), "c".to_string()]);
    assert_eq!(shares.list.len(), 1);
    assert_eq!(shares.list[0].id, "b");
  }

  #[test]
  fn allows_only_what_is_shared() {
    let shares = Shares {
      list: vec![share("a", Some(100)), share("b", Some(10))],
    };
    let allow = shares.allow(50);
    assert!(allow.allows("root-a", false));
    // no blob of it alone: its code is needed
    assert!(!allow.allows("root-a", true));
    assert!(!allow.allows("book-a", true));
    // a blob of the collection is no hash seq to follow
    assert!(!allow.allows("book-a", false));
    // expired
    assert!(!allow.allows("root-b", false));
    assert!(!allow.allows("book-b", true));
    assert!(!allow.allows("other", true));
    assert_eq!(Shares::default().allow(0), Allow::default());
  }

  #[test]
  fn removes_and_saves() {
    let dir =
      std::env::temp_dir().join(format!("mdsilo-shares-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("shares.json");
    let mut shares = Shares {
      list: vec![share("a", None), share("b", Some(5))],
    };
    assert_eq!(shares.remove("a").map(|s| s.id), Some("a".into()));
    assert!(shares.remove("a").is_none());
    shares.save(&path).unwrap();
    assert_eq!(Shares::load(&path), shares);
    assert_eq!(Shares::load(&dir.join("missing.json")), Shares::default());
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
