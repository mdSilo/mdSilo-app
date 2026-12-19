//! The secret key of this device as a node: made once, kept in the app's
//! data dir, never in the workspace (synced, it would make two devices one).

use iroh::SecretKey;
use std::path::Path;

pub fn load_or_create(path: &Path) -> std::io::Result<SecretKey> {
  if let Ok(bytes) = std::fs::read(path)
    && let Ok(bytes) = <[u8; 32]>::try_from(bytes.as_slice())
  {
    return Ok(SecretKey::from_bytes(&bytes));
  }
  let key = SecretKey::generate();
  crate::atomic::write_atomic_private(path, &key.to_bytes())?;
  Ok(key)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn makes_once_then_keeps() {
    let dir =
      std::env::temp_dir().join(format!("mdsilo-identity-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("secret.key");
    let made = load_or_create(&path).unwrap();
    let again = load_or_create(&path).unwrap();
    assert_eq!(made.public(), again.public());
    // unreadable: a new one
    std::fs::write(&path, b"short").unwrap();
    let other = load_or_create(&path).unwrap();
    assert_ne!(other.public(), made.public());
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
