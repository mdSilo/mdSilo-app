//! The voices of Microsoft Edge's Read Aloud: free, no key, online. The
//! same service as the `edge-tts` project, over its WebSocket; see also
//! src/speech/edge.ts, the same for the web build.

use serde::Deserialize;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tungstenite::client::IntoClientRequest;
use tungstenite::http::HeaderValue;
use tungstenite::{Message, WebSocket};

use super::online::{checked, client, escape_xml, voice_for};
use super::{Audio, Config, Engine, EngineInfo, Kind, Result, SpeakOptions, Voice};

use super::edge_token;

// What the service checks, as `edge-tts` sends it (src/edge_tts/constants.py
// and drm.py): when the service refuses with a 403 and the clock is right,
// one of these, or the token, has changed there.
const HOST: &str = "speech.platform.bing.com";
const TRUSTED_CLIENT_TOKEN: &str = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION: &str = "143.0.3650.75";
const ORIGIN: &str = "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold";
/// speaks every language: the voice when none of the language is known
const DEFAULT_VOICE: &str = "en-US-AvaMultilingualNeural";
const TIMEOUT: Duration = Duration::from_secs(30);

/// seconds the clock here is behind the service's, learned from a refusal
static CLOCK_SKEW: AtomicI64 = AtomicI64::new(0);

fn user_agent() -> String {
  let major = CHROMIUM_FULL_VERSION.split('.').next().unwrap_or("143");
  format!(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36 Edg/{major}.0.0.0"
  )
}

fn query() -> String {
  let now = chrono::Utc::now().timestamp() + CLOCK_SKEW.load(Ordering::Relaxed);
  format!(
    "TrustedClientToken={TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC={}&Sec-MS-GEC-Version={}-{CHROMIUM_FULL_VERSION}",
    edge_token::sec_ms_gec(now, TRUSTED_CLIENT_TOKEN),
    edge_token::VERSION
  )
}

/// A refusal of the service with the clock right: what it asks has changed.
const REFUSED: &str = "Edge speech refused: 403. The service may have changed what it asks: update the app";

/// An id never the same, as the hex of a UUID.
fn uuid() -> String {
  use md5::Digest;
  use std::sync::atomic::AtomicU64;
  static COUNT: AtomicU64 = AtomicU64::new(0);
  let mut hasher = md5::Md5::new();
  hasher.update(
    format!(
      "{:?}-{}-{}",
      std::time::SystemTime::now(),
      std::process::id(),
      COUNT.fetch_add(1, Ordering::Relaxed)
    )
    .as_bytes(),
  );
  crate::books::hex(&hasher.finalize())
}

/// The time as the service writes it, as JavaScript's `Date.toString`.
fn timestamp() -> String {
  chrono::Utc::now()
    .format("%a %b %d %Y %H:%M:%S GMT+0000 (Coordinated Universal Time)")
    .to_string()
}

fn ssml(text: &str, lang: &str, voice: &str) -> String {
  format!(
    "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='{}'><voice name='{}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>{}</prosody></voice></speak>",
    escape_xml(lang),
    escape_xml(voice),
    escape_xml(text)
  )
}

/// The audio of a binary message, if it is audio: a header of the length
/// given by its 2 first bytes, then the audio.
fn audio_of(data: &[u8]) -> Option<&[u8]> {
  if data.len() < 2 {
    return None;
  }
  let len = u16::from_be_bytes([data[0], data[1]]) as usize;
  let header = data.get(2..2 + len)?;
  let header = std::str::from_utf8(header).ok()?;
  header
    .split("\r\n")
    .any(|l| l == "Path:audio")
    .then(|| &data[2 + len..])
}

fn is_turn_end(text: &str) -> bool {
  text.split("\r\n").any(|l| l == "Path:turn.end")
}

/// A voice of the list of the service.
#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct EdgeVoice {
  short_name: String,
  locale: String,
  #[serde(default)]
  gender: String,
}

fn parse_voices(json: &[u8]) -> Result<Vec<Voice>> {
  let voices: Vec<EdgeVoice> =
    serde_json::from_slice(json).map_err(|e| e.to_string())?;
  Ok(
    voices
      .into_iter()
      .map(|v| Voice {
        name: if v.gender.is_empty() {
          v.short_name.clone()
        } else {
          format!("{} ({})", v.short_name, v.gender)
        },
        id: v.short_name,
        lang: v.locale,
      })
      .collect(),
  )
}

trait Stream: Read + Write {}
impl<T: Read + Write> Stream for T {}

fn tls(tcp: TcpStream) -> Result<Box<dyn Stream>> {
  #[cfg(not(target_os = "android"))]
  use rustls_platform_verifier::BuilderVerifierExt;
  // the provider named: two are built in the app, none is the default;
  // aws-lc-rs, as reqwest, with post-quantum key exchange (ring's is
  // deprecated for lacking it)
  let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
  let config = rustls::ClientConfig::builder_with_provider(provider)
    .with_safe_default_protocol_versions()
    .map_err(|e| e.to_string())?;
  #[cfg(not(target_os = "android"))]
  let config = config.with_platform_verifier().map_err(|e| e.to_string())?;
  // see http.rs
  #[cfg(target_os = "android")]
  let config = {
    let mut roots = rustls::RootCertStore::empty();
    roots.add_parsable_certificates(
      webpki_root_certs::TLS_SERVER_ROOT_CERTS.iter().cloned(),
    );
    config.with_root_certificates(roots)
  };
  let config = config.with_no_client_auth();
  let name =
    rustls::pki_types::ServerName::try_from(HOST).map_err(|e| e.to_string())?;
  let conn = rustls::ClientConnection::new(Arc::new(config), name)
    .map_err(|e| e.to_string())?;
  Ok(Box::new(rustls::StreamOwned::new(conn, tcp)))
}

enum Refused {
  /// the clock here is off: the seconds to add
  Clock(i64),
  Other(String),
}

fn connect() -> std::result::Result<WebSocket<Box<dyn Stream>>, Refused> {
  let other = |e: String| Refused::Other(e);
  let url = format!(
    "wss://{HOST}/consumer/speech/synthesize/readaloud/edge/v1?{}&ConnectionId={}",
    query(),
    uuid()
  );
  let mut request = url
    .into_client_request()
    .map_err(|e| other(e.to_string()))?;
  let headers = request.headers_mut();
  let muid = uuid().to_uppercase();
  for (name, value) in [
    ("Pragma", "no-cache".to_string()),
    ("Cache-Control", "no-cache".into()),
    ("Origin", ORIGIN.into()),
    ("User-Agent", user_agent()),
    ("Accept-Encoding", "gzip, deflate, br, zstd".into()),
    ("Accept-Language", "en-US,en;q=0.9".into()),
    ("Cookie", format!("muid={muid};")),
  ] {
    let value = HeaderValue::from_str(&value).map_err(|e| other(e.to_string()))?;
    headers.insert(name, value);
  }
  let addr = (HOST, 443)
    .to_socket_addrs()
    .map_err(|e| other(e.to_string()))?
    .next()
    .ok_or_else(|| other(format!("No address of {HOST}")))?;
  let tcp =
    TcpStream::connect_timeout(&addr, TIMEOUT).map_err(|e| other(e.to_string()))?;
  tcp
    .set_read_timeout(Some(TIMEOUT))
    .map_err(|e| other(e.to_string()))?;
  tcp
    .set_write_timeout(Some(TIMEOUT))
    .map_err(|e| other(e.to_string()))?;
  let stream = tls(tcp).map_err(other)?;
  match tungstenite::client::client(request, stream) {
    Ok((socket, _)) => Ok(socket),
    Err(tungstenite::HandshakeError::Failure(tungstenite::Error::Http(
      response,
    ))) => {
      let status = response.status();
      let server_time = response
        .headers()
        .get("Date")
        .and_then(|d| d.to_str().ok())
        .and_then(|d| chrono::DateTime::parse_from_rfc2822(d).ok());
      match server_time {
        Some(time) if status == 403 => Err(Refused::Clock(
          time.timestamp() - chrono::Utc::now().timestamp(),
        )),
        _ => Err(other(format!("Edge speech refused: {status}"))),
      }
    }
    Err(e) => Err(other(e.to_string())),
  }
}

/// The audio of the SSML, in MP3.
fn synthesize_ssml(ssml: &str) -> Result<Vec<u8>> {
  let mut socket = match connect() {
    Ok(socket) => socket,
    // once again, with the clock of the service
    Err(Refused::Clock(skew)) => {
      CLOCK_SKEW.store(skew, Ordering::Relaxed);
      connect().map_err(|e| match e {
        Refused::Clock(_) => REFUSED.to_string(),
        Refused::Other(e) => e,
      })?
    }
    Err(Refused::Other(e)) => return Err(e),
  };
  let send = |socket: &mut WebSocket<Box<dyn Stream>>, text: String| {
    socket
      .send(Message::Text(text.into()))
      .map_err(|e| e.to_string())
  };
  let time = timestamp();
  send(
    &mut socket,
    format!(
      "X-Timestamp:{time}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{{\"context\":{{\"synthesis\":{{\"audio\":{{\"metadataoptions\":{{\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"false\"}},\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}}}}}\r\n"
    ),
  )?;
  send(
    &mut socket,
    format!(
      "X-RequestId:{}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:{time}Z\r\nPath:ssml\r\n\r\n{ssml}",
      uuid()
    ),
  )?;
  let mut audio = Vec::new();
  loop {
    match socket.read().map_err(|e| e.to_string())? {
      Message::Binary(data) => {
        if let Some(bytes) = audio_of(&data) {
          audio.extend_from_slice(bytes);
        }
      }
      Message::Text(text) if is_turn_end(text.as_str()) => break,
      Message::Close(_) => break,
      _ => {}
    }
  }
  let _ = socket.close(None);
  if audio.is_empty() {
    return Err("Edge speech made no audio".into());
  }
  Ok(audio)
}

#[derive(Default)]
pub struct Edge {
  /// the voices, asked once
  voices: Mutex<Option<Vec<Voice>>>,
}

impl Engine for Edge {
  fn info(&self) -> EngineInfo {
    EngineInfo {
      id: "edge",
      name: "Microsoft Edge (free)",
      kind: Kind::Audio,
      online: true,
      fields: vec![],
    }
  }

  fn available(&self, _config: &Config) -> bool {
    true
  }

  fn voices(&self, _config: &Config) -> Result<Vec<Voice>> {
    {
      let cached = self.voices.lock().unwrap_or_else(|e| e.into_inner());
      if let Some(voices) = cached.as_ref() {
        return Ok(voices.clone());
      }
    }
    let url = format!(
      "https://{HOST}/consumer/speech/synthesize/readaloud/voices/list?{}",
      query()
    );
    let response = client()?
      .get(&url)
      .header("User-Agent", user_agent())
      .send()
      .map_err(|e| e.to_string())?;
    let voices = parse_voices(&checked(response)?)?;
    *self.voices.lock().unwrap_or_else(|e| e.into_inner()) = Some(voices.clone());
    Ok(voices)
  }

  fn synthesize(
    &self,
    text: &str,
    options: &SpeakOptions,
    config: &Config,
  ) -> Result<Audio> {
    let voice = voice_for(options, &self.voices(config).unwrap_or_default())
      .unwrap_or_else(|| DEFAULT_VOICE.into());
    let lang = options.lang.as_deref().unwrap_or("en-US");
    Ok(Audio {
      bytes: synthesize_ssml(&ssml(text, lang, &voice))?,
      ext: "mp3",
    })
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  /// The real service, as it answers now: run by hand, or on a schedule,
  /// to learn of a change before the users do:
  /// `cargo test edge_service -- --ignored`
  #[test]
  #[ignore = "online"]
  fn edge_service() {
    let voices = Edge::default().voices(&Config::default()).unwrap();
    assert!(voices.iter().any(|v| v.id == DEFAULT_VOICE));
    let audio = synthesize_ssml(&ssml("Hello", "en-US", DEFAULT_VOICE)).unwrap();
    assert!(audio.len() > 1000);
  }

  #[test]
  fn audio_of_messages() {
    let header = b"X-RequestId:1\r\nContent-Type:audio/mpeg\r\nPath:audio\r\n";
    let mut data = (header.len() as u16).to_be_bytes().to_vec();
    data.extend_from_slice(header);
    data.extend_from_slice(b"MP3");
    assert_eq!(audio_of(&data), Some(&b"MP3"[..]));
    let header = b"Path:other\r\n";
    let mut data = (header.len() as u16).to_be_bytes().to_vec();
    data.extend_from_slice(header);
    assert_eq!(audio_of(&data), None);
    assert_eq!(audio_of(&[0, 9]), None);
    assert!(is_turn_end("X-RequestId:1\r\nPath:turn.end\r\n\r\n{}"));
    assert!(!is_turn_end("Path:turn.start\r\n"));
  }

  #[test]
  fn voices_and_ssml() {
    let json = br#"[{"Name":"Microsoft Server Speech Text to Speech Voice (zh-CN, XiaoxiaoNeural)","ShortName":"zh-CN-XiaoxiaoNeural","Gender":"Female","Locale":"zh-CN"}]"#;
    assert_eq!(
      parse_voices(json).unwrap(),
      [Voice {
        id: "zh-CN-XiaoxiaoNeural".into(),
        name: "zh-CN-XiaoxiaoNeural (Female)".into(),
        lang: "zh-CN".into()
      }]
    );
    assert!(ssml("a & b", "en-US", "v").contains(">a &amp; b</prosody>"));
  }
}
