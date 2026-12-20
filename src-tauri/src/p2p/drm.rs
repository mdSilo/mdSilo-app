//! Books under DRM are not shared: an EPUB with content encrypted (not only
//! its fonts obfuscated) or with Adobe or Readium rights, a MOBI/AZW/AZW3
//! encrypted. PDF is not checked: a password for its permissions only is
//! common and harmless.

use std::fs::File;
use std::io::Read;
use std::path::Path;

/// the font obfuscation of EPUB, IDPF's and Adobe's: not DRM
const FONT_OBFUSCATION: &[&str] = &[
  "http://www.idpf.org/2008/embedding",
  "http://ns.adobe.com/pdf/enc#RC",
];

/// at most read of META-INF/encryption.xml
const MAX_ENCRYPTION_XML: u64 = 1 << 20;

/// The book is under DRM, by its extension and content; a book that cannot
/// be read is not, its reading fails elsewhere.
pub fn is_protected(path: &Path) -> bool {
  let ext = path
    .extension()
    .and_then(|e| e.to_str())
    .map(|e| e.to_ascii_lowercase())
    .unwrap_or_default();
  match ext.as_str() {
    "epub" => epub_protected(path),
    "mobi" | "azw" | "azw3" => crate::ebook::mobi_encrypted(path),
    _ => false,
  }
}

fn epub_protected(path: &Path) -> bool {
  let Ok(file) = File::open(path) else {
    return false;
  };
  let Ok(mut zip) = zip::ZipArchive::new(file) else {
    return false;
  };
  // by name, any case: the readers do not mind it
  let named = |wanted: &str| {
    zip
      .file_names()
      .filter_map(|n| n.ok().map(|n| n.to_string()))
      .find(|n| n.eq_ignore_ascii_case(wanted))
  };
  // Adobe ADEPT, Readium LCP
  if named("META-INF/rights.xml").is_some()
    || named("META-INF/license.lcpl").is_some()
  {
    return true;
  }
  let Some(name) = named("META-INF/encryption.xml") else {
    return false;
  };
  // there but not read whole: taken as DRM, not let through
  let Ok(entry) = zip.by_name(&name) else {
    return true;
  };
  let mut bytes = Vec::new();
  if entry
    .take(MAX_ENCRYPTION_XML + 1)
    .read_to_end(&mut bytes)
    .is_err()
    || bytes.len() as u64 > MAX_ENCRYPTION_XML
  {
    return true;
  }
  encryption_is_drm(&xml_text(&bytes))
}

/// The text of XML bytes: UTF-16 by its byte order mark, else UTF-8
fn xml_text(bytes: &[u8]) -> String {
  let utf16 = |be: bool| {
    let units: Vec<u16> = bytes[2..]
      .as_chunks::<2>()
      .0
      .iter()
      .map(|c| {
        if be {
          u16::from_be_bytes([c[0], c[1]])
        } else {
          u16::from_le_bytes([c[0], c[1]])
        }
      })
      .collect();
    String::from_utf16_lossy(&units)
  };
  match bytes {
    [0xFE, 0xFF, ..] => utf16(true),
    [0xFF, 0xFE, ..] => utf16(false),
    _ => String::from_utf8_lossy(bytes).into_owned(),
  }
}

/// Any content encrypted by other than font obfuscation
pub fn encryption_is_drm(xml: &str) -> bool {
  static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
  let re = RE.get_or_init(|| {
    regex::Regex::new(r#"EncryptionMethod[^>]*Algorithm\s*=\s*["']([^"']+)["']"#)
      .expect("valid regex")
  });
  re.captures_iter(xml)
    .any(|c| !FONT_OBFUSCATION.contains(&c[1].trim()))
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::io::Write;

  const OBFUSCATED: &str = r#"<encryption><enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
    <enc:CipherData><enc:CipherReference URI="fonts/a.otf"/></enc:CipherData>
  </enc:EncryptedData></encryption>"#;

  const ENCRYPTED: &str = r#"<encryption><EncryptedData>
    <EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <CipherData><CipherReference URI="OEBPS/ch1.xhtml"/></CipherData>
  </EncryptedData></encryption>"#;

  #[test]
  fn tells_drm_from_font_obfuscation() {
    assert!(!encryption_is_drm(OBFUSCATED));
    assert!(encryption_is_drm(ENCRYPTED));
    assert!(encryption_is_drm(&format!("{OBFUSCATED}{ENCRYPTED}")));
    assert!(!encryption_is_drm(""));
  }

  fn epub(dir: &Path, name: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
    let path = dir.join(name);
    let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
    let options = zip::write::SimpleFileOptions::default();
    for (name, content) in files {
      zip.start_file(*name, options).unwrap();
      zip.write_all(content.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    path
  }

  #[test]
  fn reads_epubs() {
    let dir =
      std::env::temp_dir().join(format!("mdsilo-drm-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let plain = epub(&dir, "plain.epub", &[("mimetype", "application/epub+zip")]);
    let fonts = epub(
      &dir,
      "fonts.epub",
      &[("META-INF/encryption.xml", OBFUSCATED)],
    );
    let drm = epub(&dir, "drm.epub", &[("META-INF/encryption.xml", ENCRYPTED)]);
    let adobe = epub(&dir, "adobe.epub", &[("META-INF/rights.xml", "<rights/>")]);
    assert!(!is_protected(&plain));
    assert!(!is_protected(&fonts));
    assert!(is_protected(&drm));
    assert!(is_protected(&adobe));
    // the names in another case, the XML in UTF-16
    let upper = epub(
      &dir,
      "upper.epub",
      &[("meta-inf/ENCRYPTION.xml", ENCRYPTED)],
    );
    assert!(is_protected(&upper));
    let mut utf16 = vec![0xFF, 0xFE];
    utf16.extend(ENCRYPTED.encode_utf16().flat_map(|u| u.to_le_bytes()));
    assert!(encryption_is_drm(&xml_text(&utf16)));
    // too big to read whole: taken as DRM
    let big = format!("{OBFUSCATED}{}", " ".repeat(MAX_ENCRYPTION_XML as usize));
    let big = epub(&dir, "big.epub", &[("META-INF/encryption.xml", &big)]);
    assert!(is_protected(&big));
    // not a zip: not ours to tell
    let broken = dir.join("broken.epub");
    std::fs::write(&broken, b"nope").unwrap();
    assert!(!is_protected(&broken));
    assert!(!is_protected(&dir.join("a.pdf")));
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
