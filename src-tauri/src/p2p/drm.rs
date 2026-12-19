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
  // Adobe ADEPT, Readium LCP
  for rights in ["META-INF/rights.xml", "META-INF/license.lcpl"] {
    if zip.by_name(rights).is_ok() {
      return true;
    }
  }
  let Ok(entry) = zip.by_name("META-INF/encryption.xml") else {
    return false;
  };
  let mut xml = String::new();
  if entry
    .take(MAX_ENCRYPTION_XML)
    .read_to_string(&mut xml)
    .is_err()
  {
    return false;
  }
  encryption_is_drm(&xml)
}

/// Any content encrypted by other than font obfuscation
pub fn encryption_is_drm(xml: &str) -> bool {
  let re =
    regex::Regex::new(r#"EncryptionMethod[^>]*Algorithm\s*=\s*["']([^"']+)["']"#)
      .expect("valid regex");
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
    // not a zip: not ours to tell
    let broken = dir.join("broken.epub");
    std::fs::write(&broken, b"nope").unwrap();
    assert!(!is_protected(&broken));
    assert!(!is_protected(&dir.join("a.pdf")));
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
