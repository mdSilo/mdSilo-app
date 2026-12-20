//! What a share holds, as told by its sender: `manifest.json`, the first
//! file of the collection. Shown to the receiver and matched against the
//! library, never trusted: the names are made safe here, the content is
//! checked by its BLAKE3 hash, the sizes by what comes.

use serde::{Deserialize, Serialize};

/// The name of the manifest in the collection, its first file
pub const MANIFEST_NAME: &str = "manifest.json";
pub const MANIFEST_VERSION: u32 = 1;
pub const MAX_MANIFEST_BYTES: usize = 64 * 1024;
/// as `MAX_BOOK_BYTES` of src/feed/opds.ts
pub const MAX_BOOK_BYTES: u64 = 512 << 20;
pub const MAX_ITEMS: usize = 64;
/// the annotations of a book, Markdown
pub const MAX_ANNOTATIONS_BYTES: u64 = 16 << 20;
const MAX_NAME_BYTES: usize = 200;

/// The extensions of the book files, as `BOOK_EXTS` of src/reader/document.ts
const BOOK_EXTS: &[&str] =
  &["epub", "pdf", "mobi", "azw", "azw3", "cbz", "fb2", "fbz"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
  pub version: u32,
  #[serde(default)]
  pub from: Sender,
  #[serde(default)]
  pub created_at: String,
  pub items: Vec<Item>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Sender {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
  Book,
  Annotations,
  /// of a later version: skipped
  #[serde(other)]
  Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
  pub kind: ItemKind,
  /// its name in the collection, a plain file name
  pub name: String,
  #[serde(default)]
  pub size: u64,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub title: Option<String>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub authors: Vec<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub format: Option<String>,
  /// the id of the book in the library, see books.rs
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub book_hash: Option<String>,
  /// of annotations: the name of their book
  #[serde(default, rename = "for", skip_serializing_if = "Option::is_none")]
  pub for_name: Option<String>,
}

/// The manifest of a share as received: matched against the names of its
/// collection (all its items, those of a later version too), then its
/// unknown items left out; a book in it at least.
pub fn read(bytes: &[u8], names: &[String]) -> Result<Manifest, String> {
  let mut manifest = parse(bytes)?;
  check_names(&manifest, names)?;
  manifest.items.retain(|i| i.kind != ItemKind::Unknown);
  if !manifest.items.iter().any(|i| i.kind == ItemKind::Book) {
    return Err("The share holds no book".into());
  }
  Ok(manifest)
}

/// The manifest of the bytes received, all its items.
pub fn parse(bytes: &[u8]) -> Result<Manifest, String> {
  if bytes.len() > MAX_MANIFEST_BYTES {
    return Err("The manifest of the share is too big".into());
  }
  let manifest: Manifest = serde_json::from_slice(bytes)
    .map_err(|e| format!("The manifest of the share cannot be read: {e}"))?;
  if manifest.version != MANIFEST_VERSION {
    return Err(format!(
      "The share was made by another version of mdSilo (manifest {})",
      manifest.version
    ));
  }
  if manifest.items.is_empty() {
    return Err("The share holds no book".into());
  }
  if manifest.items.len() > MAX_ITEMS {
    return Err(format!(
      "The share holds too many files (at most {MAX_ITEMS})"
    ));
  }
  Ok(manifest)
}

/// The manifest matches the names of the collection: the manifest first,
/// then exactly the files it tells of, each once.
pub fn check_names(manifest: &Manifest, names: &[String]) -> Result<(), String> {
  use std::collections::HashSet;
  let bad = || Err("The share does not hold what it tells".to_string());
  let Some((first, files)) = names.split_first() else {
    return bad();
  };
  let files: HashSet<&str> = files.iter().map(String::as_str).collect();
  let items: HashSet<&str> =
    manifest.items.iter().map(|i| i.name.as_str()).collect();
  if first != MANIFEST_NAME
    || files.len() != names.len() - 1
    || items.len() != manifest.items.len()
    || files != items
  {
    return bad();
  }
  Ok(())
}

/// A file name received made safe to write: its last component, without
/// control or reserved characters, leading dots, Windows device names; None
/// if nothing is left.
pub fn safe_file_name(name: &str) -> Option<String> {
  let last = name.rsplit(['/', '\\']).next().unwrap_or("");
  let cleaned: String = last
    .chars()
    .map(|c| match c {
      '<' | '>' | ':' | '"' | '|' | '?' | '*' => '_',
      c if c.is_control() || is_bidi(c) => '_',
      c => c,
    })
    .collect();
  let cleaned = cleaned
    .trim()
    .trim_start_matches('.')
    .trim_end_matches(['.', ' ']);
  if cleaned.is_empty() {
    return None;
  }
  let (stem, ext) = match cleaned.rfind('.') {
    Some(dot) if dot > 0 => (&cleaned[..dot], &cleaned[dot..]),
    _ => (cleaned, ""),
  };
  // Windows tells a device by the name before the first dot: `CON.epub.md`
  // too; trailing spaces there ignored
  const DEVICES: &[&str] = &["CON", "PRN", "AUX", "NUL"];
  let first = cleaned.split('.').next().unwrap_or_default().trim_end();
  let upper = first.to_ascii_uppercase();
  let device = DEVICES.contains(&upper.as_str())
    || ((upper.starts_with("COM") || upper.starts_with("LPT"))
      && upper.len() == 4
      && upper.as_bytes()[3].is_ascii_digit());
  let stem = if device {
    format!("_{stem}")
  } else {
    stem.to_string()
  };
  // short enough for any file system, cut at a char boundary
  let mut stem = stem;
  while stem.len() + ext.len() > MAX_NAME_BYTES && !stem.is_empty() {
    stem.pop();
  }
  if stem.is_empty() {
    return None;
  }
  Some(format!("{stem}{ext}"))
}

/// A character that turns the direction of the text: a name shown would not
/// read as it is (e.g. `koob.exe` shown as `exe.book`)
pub fn is_bidi(c: char) -> bool {
  matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// The annotations file of a book, `<book>.md`, as `annotationsPathOf`
/// of src/reader/annotations/annotations.ts
pub fn is_annotations_name(name: &str) -> bool {
  name.len() > 3
    && name.is_char_boundary(name.len() - 3)
    && name[name.len() - 3..].eq_ignore_ascii_case(".md")
    && is_book_name(&name[..name.len() - 3])
}

/// A book file, by its extension
pub fn is_book_name(name: &str) -> bool {
  name.rsplit_once('.').is_some_and(|(stem, ext)| {
    !stem.is_empty() && BOOK_EXTS.contains(&ext.to_ascii_lowercase().as_str())
  })
}

#[cfg(test)]
mod tests {
  use super::*;

  fn book(name: &str) -> Item {
    Item {
      kind: ItemKind::Book,
      name: name.into(),
      size: 10,
      title: Some("T".into()),
      authors: vec![],
      format: Some("epub".into()),
      book_hash: None,
      for_name: None,
    }
  }

  fn manifest(items: Vec<Item>) -> Manifest {
    Manifest {
      version: 1,
      from: Sender::default(),
      created_at: String::new(),
      items,
    }
  }

  #[test]
  fn parses_and_round_trips() {
    let m = manifest(vec![book("a.epub")]);
    let bytes = serde_json::to_vec(&m).unwrap();
    assert_eq!(parse(&bytes).unwrap(), m);
  }

  fn names(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
  }

  #[test]
  fn skips_unknown_items_and_refuses_empty() {
    // the files of a later version in the collection too: matched, skipped
    let json = br#"{"version":1,"items":[{"kind":"video","name":"x.mp4"},{"kind":"book","name":"a.epub"}]}"#;
    let all = names(&["manifest.json", "a.epub", "x.mp4"]);
    let m = read(json, &all).unwrap();
    assert_eq!(m.items.len(), 1);
    assert_eq!(parse(json).unwrap().items.len(), 2);
    let only = br#"{"version":1,"items":[{"kind":"video","name":"x"}]}"#;
    assert!(read(only, &names(&["manifest.json", "x"])).is_err());
    // annotations alone: no book
    let notes = br#"{"version":1,"items":[{"kind":"annotations","name":"a.epub.md","for":"a.epub"}]}"#;
    assert!(read(notes, &names(&["manifest.json", "a.epub.md"])).is_err());
    let many: Vec<Item> = (0..=MAX_ITEMS)
      .map(|i| book(&format!("{i}.epub")))
      .collect();
    let bytes = serde_json::to_vec(&manifest(many)).unwrap();
    assert!(parse(&bytes).unwrap_err().contains("too many"));
    assert!(
      parse(br#"{"version":2,"items":[{"kind":"book","name":"a.epub"}]}"#).is_err()
    );
    assert!(parse(b"not json").is_err());
    assert!(parse(&vec![b' '; MAX_MANIFEST_BYTES + 1]).is_err());
  }

  #[test]
  fn checks_the_names_of_the_collection() {
    let m = manifest(vec![book("a.epub"), book("b.pdf")]);
    assert!(check_names(&m, &names(&["manifest.json", "b.pdf", "a.epub"])).is_ok());
    // a name twice, in the manifest or the collection: refused
    let twice = manifest(vec![book("a.epub"), book("a.epub")]);
    assert!(
      check_names(&twice, &names(&["manifest.json", "a.epub", "evil.bin"])).is_err()
    );
    assert!(
      check_names(&m, &names(&["manifest.json", "a.epub", "a.epub"])).is_err()
    );
    assert!(check_names(&m, &names(&["a.epub", "b.pdf", "manifest.json"])).is_err());
    assert!(check_names(&m, &names(&["manifest.json", "a.epub"])).is_err());
    assert!(check_names(&m, &names(&["manifest.json", "a.epub", "c.pdf"])).is_err());
    assert!(check_names(&m, &[]).is_err());
  }

  #[test]
  fn makes_names_safe() {
    assert_eq!(
      safe_file_name("../../etc/passwd").as_deref(),
      Some("passwd")
    );
    assert_eq!(
      safe_file_name("C:\\Users\\x\\book.epub").as_deref(),
      Some("book.epub")
    );
    assert_eq!(safe_file_name("/abs/a.epub").as_deref(), Some("a.epub"));
    assert_eq!(
      safe_file_name("..hidden.epub").as_deref(),
      Some("hidden.epub")
    );
    assert_eq!(
      safe_file_name("a<b>:c?.epub").as_deref(),
      Some("a_b__c_.epub")
    );
    assert_eq!(safe_file_name("x\u{0}y\n.pdf").as_deref(), Some("x_y_.pdf"));
    assert_eq!(safe_file_name("CON.epub").as_deref(), Some("_CON.epub"));
    assert_eq!(safe_file_name("com1.pdf").as_deref(), Some("_com1.pdf"));
    // a device by the name before the first dot
    assert_eq!(
      safe_file_name("CON.epub.md").as_deref(),
      Some("_CON.epub.md")
    );
    assert_eq!(safe_file_name("nul .a.pdf").as_deref(), Some("_nul .a.pdf"));
    assert_eq!(
      safe_file_name("a\u{202E}buPe.exe.epub").as_deref(),
      Some("a_buPe.exe.epub")
    );
    assert_eq!(
      safe_file_name("console.pdf").as_deref(),
      Some("console.pdf")
    );
    assert_eq!(safe_file_name("name. ").as_deref(), Some("name"));
    assert_eq!(safe_file_name(".."), None);
    assert_eq!(safe_file_name("a/"), None);
    assert_eq!(safe_file_name("   "), None);
    let long = format!("{}.epub", "书".repeat(100));
    let safe = safe_file_name(&long).unwrap();
    assert!(safe.len() <= MAX_NAME_BYTES && safe.ends_with(".epub"));
  }

  #[test]
  fn knows_book_names() {
    assert!(is_book_name("a.EPUB"));
    assert!(is_book_name("a.b.azw3"));
    assert!(!is_book_name("a.exe"));
    assert!(!is_book_name(".epub"));
    assert!(!is_book_name("epub"));
    assert!(is_annotations_name("a.epub.md"));
    assert!(is_annotations_name("a.PDF.MD"));
    assert!(!is_annotations_name("a.md"));
    assert!(!is_annotations_name("a.epub"));
    assert!(!is_annotations_name(".md"));
  }
}
