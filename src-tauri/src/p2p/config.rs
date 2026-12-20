//! The settings of sharing, in `<data dir>/p2p/config.json`: how the node
//! finds others and is found (Settings > Sharing, see docs/p2p-sharing.md §8).

use super::node::Net;
use iroh::{RelayMode, RelayUrl};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::str::FromStr;

/// at most so many custom relays
pub const MAX_RELAYS: usize = 8;
/// at most so many devices of one's own
pub const MAX_DEVICES: usize = 32;
const MAX_NAME_CHARS: usize = 64;
/// over a relay, at most so many MB without asking (the frontend asks)
pub const DEFAULT_RELAY_LIMIT_MB: u64 = 20;
const MAX_RELAY_LIMIT_MB: u64 = 100_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Relay {
  /// n0's public relays
  Default,
  /// the relays in `relay_urls`, e.g. one's own
  Custom,
  /// no relay: in the LAN, or directly
  None,
}

/// A device of one's own: its books sent are taken without asking
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
  /// its node id
  pub id: String,
  pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
  /// sharing on: the entry points shown, the node may run
  pub enabled: bool,
  /// told to whom gets a share
  pub display_name: String,
  pub relay: Relay,
  pub relay_urls: Vec<String>,
  /// found by n0's DNS (pkarr): needed to be reached by node id only
  pub n0_dns: bool,
  /// found by the Mainline DHT (BitTorrent's), with no server of n0
  pub dht: bool,
  /// only in the local network: no relay, no lookup out, no public address
  pub lan_only: bool,
  pub relay_limit_mb: u64,
  /// seconds; 0 until stopped
  pub default_expiry: i64,
  /// books sent by others taken (asked) while the app is open: the node
  /// runs, seen by the devices nearby
  pub listen: bool,
  pub devices: Vec<Device>,
}

impl Default for Config {
  fn default() -> Self {
    Self {
      enabled: true,
      display_name: String::new(),
      relay: Relay::Default,
      relay_urls: Vec::new(),
      n0_dns: true,
      dht: false,
      lan_only: false,
      relay_limit_mb: DEFAULT_RELAY_LIMIT_MB,
      default_expiry: super::shares::DEFAULT_EXPIRES_IN,
      listen: false,
      devices: Vec::new(),
    }
  }
}

impl Config {
  /// The config saved, or the default one if none can be read.
  pub fn load(path: &Path) -> Self {
    std::fs::read(path)
      .ok()
      .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
      .map(Self::from_saved)
      .unwrap_or_default()
  }

  /// What was saved, field by field: a field that cannot be read takes its
  /// default, a device or relay not fit is left out. Never all reset for
  /// one of them: `lan_only` or sharing off are kept, as chosen.
  fn from_saved(saved: serde_json::Value) -> Self {
    use serde_json::Value;
    let Value::Object(saved) = saved else {
      return Self::default();
    };
    let Ok(Value::Object(mut fields)) = serde_json::to_value(Self::default()) else {
      return Self::default();
    };
    for (key, value) in saved {
      let before = fields.insert(key.clone(), value);
      if serde_json::from_value::<Config>(Value::Object(fields.clone())).is_err() {
        match before {
          Some(v) => fields.insert(key, v),
          None => fields.remove(&key),
        };
      }
    }
    let mut c: Config =
      serde_json::from_value(Value::Object(fields)).unwrap_or_default();
    c.devices
      .retain(|d| iroh::EndpointId::from_str(d.id.trim()).is_ok());
    c.devices.truncate(MAX_DEVICES);
    c.relay_urls
      .retain(|u| !u.trim().is_empty() && relay_url(u.trim()).is_ok());
    c.relay_urls.truncate(MAX_RELAYS);
    match c.clone().checked() {
      Ok(c) => c,
      // the relays of one's own, none fit: no relay, not n0's in their place
      Err(_) => Config {
        relay: Relay::None,
        ..c
      }
      .checked()
      .unwrap_or_default(),
    }
  }

  pub fn save(&self, path: &Path) -> std::io::Result<()> {
    let bytes = serde_json::to_vec_pretty(self)?;
    if let Some(dir) = path.parent() {
      std::fs::create_dir_all(dir)?;
    }
    crate::atomic::write_atomic(path, &bytes)
  }

  /// The config made tidy, or why it cannot be.
  pub fn checked(mut self) -> Result<Self, String> {
    self.display_name = self
      .display_name
      .trim()
      .chars()
      .filter(|c| !c.is_control())
      .take(MAX_NAME_CHARS)
      .collect();
    // the relays checked when used; else those not fit left out, the
    // settings saved still (their field hidden, not to be fixed there)
    let used = self.relay == Relay::Custom && !self.lan_only;
    let mut urls: Vec<String> = Vec::new();
    for url in &self.relay_urls {
      let url = url.trim();
      if url.is_empty() {
        continue;
      }
      let parsed = match relay_url(url) {
        Ok(u) => u.to_string(),
        Err(e) if used => return Err(e),
        Err(_) => continue,
      };
      if !urls.contains(&parsed) {
        urls.push(parsed);
      }
    }
    if urls.len() > MAX_RELAYS {
      if used {
        return Err(format!("At most {MAX_RELAYS} relays"));
      }
      urls.truncate(MAX_RELAYS);
    }
    if used && urls.is_empty() {
      return Err("No relay URL given".into());
    }
    self.relay_urls = urls;
    let mut devices: Vec<Device> = Vec::new();
    for d in &self.devices {
      let id = iroh::EndpointId::from_str(d.id.trim())
        .map_err(|_| format!("Not a node id: {}", d.id))?
        .to_string();
      if devices.iter().any(|x| x.id == id) {
        continue;
      }
      let name: String = d
        .name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
      devices.push(Device { id, name });
    }
    if devices.len() > MAX_DEVICES {
      return Err(format!("At most {MAX_DEVICES} devices"));
    }
    self.devices = devices;
    self.relay_limit_mb = self.relay_limit_mb.min(MAX_RELAY_LIMIT_MB);
    if self.default_expiry != 0 {
      self.default_expiry = self.default_expiry.clamp(60, 365 * 86400);
    }
    Ok(self)
  }

  /// How the node finds others, by this config.
  pub fn net(&self) -> Net {
    if self.lan_only {
      return Net {
        relay: RelayMode::Disabled,
        n0_dns: false,
        dht: false,
        mdns: true,
        lan_only: true,
      };
    }
    let relay = match self.relay {
      Relay::Default => RelayMode::Default,
      Relay::None => RelayMode::Disabled,
      Relay::Custom => {
        RelayMode::custom(self.relay_urls.iter().filter_map(|u| relay_url(u).ok()))
      }
    };
    Net {
      relay,
      n0_dns: self.n0_dns,
      dht: self.dht,
      mdns: true,
      lan_only: false,
    }
  }

  /// A device of one's own, by its node id
  pub fn is_mine(&self, id: &str) -> bool {
    self.devices.iter().any(|d| d.id == id)
  }

  /// The node must start anew when this changes to `other`.
  pub fn net_differs(&self, other: &Config) -> bool {
    let key =
      |c: &Config| (c.lan_only, c.relay, c.relay_urls.clone(), c.n0_dns, c.dht);
    key(self) != key(other)
  }
}

fn relay_url(url: &str) -> Result<RelayUrl, String> {
  let bad = || format!("Not a relay URL: {url}");
  let parsed = RelayUrl::from_str(url).map_err(|_| bad())?;
  let ok = matches!(parsed.scheme(), "https" | "http")
    && parsed.host_str().is_some_and(|h| !h.is_empty());
  if ok { Ok(parsed) } else { Err(bad()) }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn checks_configs() {
    let c = Config {
      display_name: "  Bo\u{7}b  ".into(),
      relay: Relay::Custom,
      relay_urls: vec![
        " https://relay.example.com ".into(),
        "".into(),
        "https://relay.example.com".into(),
      ],
      relay_limit_mb: u64::MAX,
      default_expiry: 5,
      ..Default::default()
    }
    .checked()
    .unwrap();
    assert_eq!(c.display_name, "Bob");
    assert_eq!(c.relay_urls, ["https://relay.example.com/"]);
    assert_eq!(c.relay_limit_mb, MAX_RELAY_LIMIT_MB);
    assert_eq!(c.default_expiry, 60);
    assert!(matches!(c.net().relay, RelayMode::Custom(_)));
    let bad = |urls: &[&str]| Config {
      relay: Relay::Custom,
      relay_urls: urls.iter().map(|u| u.to_string()).collect(),
      ..Default::default()
    };
    assert!(bad(&[]).checked().is_err());
    assert!(bad(&["ftp://x.org"]).checked().is_err());
    assert!(bad(&["not a url"]).checked().is_err());
    // not used: a bad one left out, the settings saved
    let unused = Config {
      relay: Relay::Default,
      ..bad(&["not a url", "https://relay.example.com"])
    };
    assert_eq!(
      unused.checked().unwrap().relay_urls,
      ["https://relay.example.com/"]
    );
    let lan = Config {
      lan_only: true,
      ..bad(&["not a url"])
    };
    assert!(lan.checked().unwrap().relay_urls.is_empty());
    let until_stopped = Config {
      default_expiry: 0,
      ..Default::default()
    };
    assert_eq!(until_stopped.checked().unwrap().default_expiry, 0);
  }

  #[test]
  fn checks_devices() {
    let id = iroh::SecretKey::generate().public().to_string();
    let c = Config {
      devices: vec![
        Device {
          id: format!(" {id} "),
          name: " Laptop\u{7} ".into(),
        },
        Device {
          id: id.clone(),
          name: "again".into(),
        },
      ],
      ..Default::default()
    }
    .checked()
    .unwrap();
    assert_eq!(c.devices.len(), 1);
    assert_eq!(c.devices[0].name, "Laptop");
    assert!(c.is_mine(&id));
    assert!(!c.is_mine("other"));
    let bad = Config {
      devices: vec![Device {
        id: "nope".into(),
        name: String::new(),
      }],
      ..Default::default()
    };
    assert!(bad.checked().is_err());
  }

  #[test]
  fn tells_the_network() {
    let c = Config::default();
    let net = c.net();
    assert!(matches!(net.relay, RelayMode::Default));
    assert!(net.n0_dns && !net.dht && !net.lan_only);
    let lan = Config {
      lan_only: true,
      dht: true,
      ..Default::default()
    };
    let net = lan.net();
    assert!(matches!(net.relay, RelayMode::Disabled));
    assert!(!net.n0_dns && !net.dht && net.lan_only && net.mdns);
    assert!(c.net_differs(&lan));
    let renamed = Config {
      display_name: "x".into(),
      relay_limit_mb: 1,
      ..Default::default()
    };
    assert!(!c.net_differs(&renamed));
  }

  #[test]
  fn loads_and_saves() {
    let dir =
      std::env::temp_dir().join(format!("mdsilo-p2p-config-{}", std::process::id()));
    let path = dir.join("config.json");
    assert_eq!(Config::load(&path), Config::default());
    let c = Config {
      dht: true,
      display_name: "Ann".into(),
      ..Default::default()
    };
    c.save(&path).unwrap();
    assert_eq!(Config::load(&path), c);
    // fields missing: their defaults
    std::fs::write(&path, br#"{"dht":true}"#).unwrap();
    let c = Config::load(&path);
    assert!(c.dht && c.n0_dns && c.enabled);
    std::fs::write(&path, b"nonsense").unwrap();
    assert_eq!(Config::load(&path), Config::default());
    // a device not a node id, a field not read: left out, the rest kept
    let id = iroh::SecretKey::generate().public().to_string();
    let saved = format!(
      r#"{{"lanOnly":true,"enabled":false,"relayLimitMb":"x",
      "devices":[{{"id":"x","name":"a"}},{{"id":"{id}","name":"b"}}]}}"#
    );
    std::fs::write(&path, saved).unwrap();
    let c = Config::load(&path);
    assert!(c.lan_only && !c.enabled);
    assert_eq!(c.relay_limit_mb, DEFAULT_RELAY_LIMIT_MB);
    assert_eq!(c.devices.len(), 1);
    assert_eq!(c.devices[0].id, id);
    // one's own relays, none fit: no relay rather than n0's
    std::fs::write(&path, br#"{"relay":"custom","relayUrls":["nope"]}"#).unwrap();
    assert_eq!(Config::load(&path).relay, Relay::None);
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
