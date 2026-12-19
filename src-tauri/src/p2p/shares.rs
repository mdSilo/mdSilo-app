//! The books being shared, kept in `shares.json`: by each, the hashes it
//! lets others get and until when. The blob store holds nothing else to
//! serve, see `Allow`.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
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
      allow.roots.insert(share.root.clone());
      allow.roots_and_blobs.insert(share.root.clone());
      allow.roots_and_blobs.extend(share.blobs.iter().cloned());
    }
    allow
  }
}

/// What may be got from this node, by hex hash.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Allow {
  roots: HashSet<String>,
  roots_and_blobs: HashSet<String>,
}

impl Allow {
  /// Single blobs got too, e.g. the books published in circles.
  pub fn with_blobs(mut self, hashes: impl IntoIterator<Item = String>) -> Self {
    self.roots_and_blobs.extend(hashes);
    self
  }

  /// A request for the hash: a collection (its hash seq and children) only
  /// if shared as such, a single blob if any share holds it.
  pub fn allows(&self, hash: &str, as_blob: bool) -> bool {
    if as_blob {
      self.roots_and_blobs.contains(hash)
    } else {
      self.roots.contains(hash)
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
    }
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
    assert!(allow.allows("root-a", true));
    assert!(allow.allows("book-a", true));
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
