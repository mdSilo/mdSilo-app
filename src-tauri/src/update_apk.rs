//! The update of the Android app: an APK of the GitHub release, listed in the
//! same `latest.json` as the desktop builds (scripts/updater-json.mjs) and
//! signed by the same key. tauri-plugin-updater is for desktop only; here the
//! manifest is read and the signature checked as it does, then the installer
//! of the system asks the user, see updater.rs.

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Deserialize)]
pub struct Package {
  pub signature: String,
  pub url: String,
}

#[derive(Debug, Deserialize)]
struct Manifest {
  version: String,
  notes: Option<String>,
  pub_date: Option<String>,
  platforms: HashMap<String, Package>,
}

#[derive(Debug, Clone)]
pub struct Update {
  pub version: String,
  pub notes: Option<String>,
  pub date: Option<String>,
  pub package: Package,
}

/// The update in the manifest: a newer version, with an APK for `arch`.
pub fn update_in(
  manifest: &[u8],
  current: &semver::Version,
  arch: &str,
) -> Result<Option<Update>, String> {
  let manifest: Manifest =
    serde_json::from_slice(manifest).map_err(|e| e.to_string())?;
  let version = semver::Version::parse(manifest.version.trim_start_matches('v'))
    .map_err(|e| e.to_string())?;
  if version <= *current {
    return Ok(None);
  }
  let mut platforms = manifest.platforms;
  // none: a release without an Android build, nothing to update to
  Ok(
    platforms
      .remove(&format!("android-{arch}"))
      .map(|package| Update {
        version: version.to_string(),
        notes: manifest.notes,
        date: manifest.pub_date,
        package,
      }),
  )
}

fn text_of(base64: &str) -> Result<String, String> {
  let bytes = BASE64_STANDARD
    .decode(base64.trim())
    .map_err(|e| e.to_string())?;
  String::from_utf8(bytes).map_err(|e| e.to_string())
}

/// The download is as signed in the release; `pubkey` as in tauri.conf.json.
pub fn verify(data: &[u8], signature: &str, pubkey: &str) -> Result<(), String> {
  use minisign_verify::{PublicKey, Signature};
  let error = |e: minisign_verify::Error| format!("The signature: {e}");
  let key = PublicKey::decode(&text_of(pubkey)?).map_err(error)?;
  let signature = Signature::decode(&text_of(signature)?).map_err(error)?;
  key.verify(data, &signature, true).map_err(error)
}

#[cfg(test)]
mod tests {
  use super::*;

  // a key made for this test: `tauri signer generate`, `tauri signer sign`
  const PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEVCQ0M2QjBDMTY5RDg5RjUKUldUMWlaMFdER3ZNNnp2ODA3d2FpMDBQbFQyWkI1NjIvSmV5Vm5WRXlNR1JTRDlwWVp5K1ErVVEK";
  const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUMWlaMFdER3ZNNjBjaVRGMGN6azdJNWRleHVyR0NDVStoVzJnMWJRVHJuNThLVHp1TnZXQ0NQKy95THdxQUZXWlFvQjNwWk5LTkpGN040clc3TW9JRVMyV3NxT01aMndVPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MzI3MjY5CWZpbGU6YS5hcGsKd2ZzQXlIaTk3UEp6RG9ScUwvTklmanVPVnp1L05keTFVdnBPTE9sckNjWjcwdU5HcFNpc2tTTVltaytVS0tGRURiQW40a3pzM1NLK2ZQeHB2L283QWc9PQo=";

  #[test]
  fn verifies_what_the_cli_signs() {
    assert!(verify(b"an apk", SIGNATURE, PUBKEY).is_ok());
    assert!(verify(b"an apk!", SIGNATURE, PUBKEY).is_err());
    assert!(verify(b"an apk", "", PUBKEY).is_err());
    // signed by another key: that of the app
    let conf: serde_json::Value =
      serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let app = conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
    assert!(verify(b"an apk", SIGNATURE, app).is_err());
  }

  #[test]
  fn finds_a_newer_apk_of_the_arch() {
    let manifest = br#"{"version":"0.10.0","notes":"n","pub_date":"2026-12-26T00:00:00Z",
      "platforms":{"android-aarch64":{"signature":"s","url":"https://dl/a.apk"},
        "linux-x86_64":{"signature":"s","url":"https://dl/a.AppImage"}}}"#;
    let find = |current: &str, arch: &str| {
      update_in(manifest, &current.parse().unwrap(), arch).unwrap()
    };
    let update = find("0.9.0", "aarch64").unwrap();
    assert_eq!(update.version, "0.10.0");
    assert_eq!(update.package.url, "https://dl/a.apk");
    assert!(find("0.10.0", "aarch64").is_none());
    assert!(find("0.11.0", "aarch64").is_none());
    assert!(find("0.9.0", "x86").is_none());
    assert!(update_in(b"Not Found", &"0.9.0".parse().unwrap(), "x86").is_err());
  }
}
