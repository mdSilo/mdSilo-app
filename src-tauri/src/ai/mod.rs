//! AI providers (B6, see docs/ai.md): the services and local servers of
//! language models the user set up, an OpenAI-compatible API (OpenAI, Ollama,
//! LM Studio, llama.cpp, OpenRouter…) or Anthropic's.
//!
//! The requests and the answers are made and read in the frontend
//! (src/ai/protocol.ts), the same on desktop and web; here the request is only
//! sent, with the key of the provider, to the address of the provider: the key
//! never goes to the frontend, and cannot be sent anywhere else.
//!
//! A service of web search for the chat (kind `search`: SearXNG, Brave,
//! Tavily, by `settings.service`) is kept and sent to the same way.
//!
//! The providers, with their keys, are kept in the app's data dir, never in
//! the workspace, as the settings of the speech engines.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;

use crate::atomic::write_atomic_private;

pub(crate) type Result<T> = std::result::Result<T, String>;

/// A provider as kept, with its key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
  pub id: String,
  /// "openai" (any OpenAI-compatible API) or "anthropic"
  pub kind: String,
  pub label: String,
  /// e.g. https://api.openai.com/v1, http://localhost:11434/v1
  pub base_url: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub key: Option<String>,
  /// the models, tokens…: kept for the frontend, not read here
  #[serde(default)]
  pub settings: serde_json::Value,
}

/// A provider as shown to the frontend: whether it has a key, not the key.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShownProvider {
  pub id: String,
  pub kind: String,
  pub label: String,
  pub base_url: String,
  pub has_key: bool,
  pub settings: serde_json::Value,
}

impl From<&Provider> for ShownProvider {
  fn from(p: &Provider) -> Self {
    ShownProvider {
      id: p.id.clone(),
      kind: p.kind.clone(),
      label: p.label.clone(),
      base_url: p.base_url.clone(),
      has_key: p.key.as_deref().is_some_and(|k| !k.is_empty()),
      settings: p.settings.clone(),
    }
  }
}

/// A provider to save: `key` none keeps the key saved, empty forgets it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
  pub id: String,
  pub kind: String,
  pub label: String,
  pub base_url: String,
  pub key: Option<String>,
  #[serde(default)]
  pub settings: serde_json::Value,
}

const KINDS: [&str; 3] = ["openai", "anthropic", "search"];
const ANTHROPIC_VERSION: &str = "2023-06-01";

// the providers, in a file of the data dir

static CONFIG_LOCK: Mutex<()> = Mutex::new(());

fn same_origin(a: &str, b: &str) -> bool {
  match (url::Url::parse(a), url::Url::parse(b)) {
    (Ok(ua), Ok(ub)) => {
      ua.scheme() == ub.scheme()
        && ua.host_str() == ub.host_str()
        && ua.port_or_known_default() == ub.port_or_known_default()
    }
    _ => false,
  }
}

fn config_file() -> Result<PathBuf> {
  crate::storage::secret_file("ai-config.json")
    .ok_or_else(|| "No data dir for the AI settings".into())
}

fn read_providers(file: &Path) -> Vec<Provider> {
  std::fs::read(file)
    .ok()
    .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    .unwrap_or_default()
}

fn write_providers(file: &Path, providers: &[Provider]) -> Result<()> {
  let data = serde_json::to_vec_pretty(providers).map_err(|e| e.to_string())?;
  write_atomic_private(file, &data).map_err(|e| e.to_string())?;
  Ok(())
}

/// The base URL, checked: http(s), no query, no trailing slash.
fn checked_base(url: &str) -> Result<String> {
  let url = url.trim().trim_end_matches('/');
  let parsed =
    url::Url::parse(url).map_err(|e| format!("Bad address {url}: {e}"))?;
  if !matches!(parsed.scheme(), "http" | "https") {
    return Err(format!("Not an http(s) address: {url}"));
  }
  if parsed.query().is_some() || parsed.fragment().is_some() {
    return Err(format!("The address has a query: {url}"));
  }
  Ok(url.to_string())
}

/// Save a provider, new or changed.
fn save_provider(file: &Path, input: ProviderInput) -> Result<ShownProvider> {
  let id = input.id.trim();
  if id.is_empty() || id.len() > 64 {
    return Err("A provider needs an id".into());
  }
  if !KINDS.contains(&input.kind.as_str()) {
    return Err(format!("No provider kind {}", input.kind));
  }
  let base_url = checked_base(&input.base_url)?;
  let _lock = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
  let mut providers = read_providers(file);
  let old_key = providers.iter().find(|p| p.id == id).and_then(|p| {
    // Only preserve the existing key when the origin stays the same so changing
    // base_url to a different host never leaks the previous provider's secret.
    same_origin(&p.base_url, &base_url)
      .then(|| p.key.clone())
      .flatten()
  });
  let key = match input.key.map(|k| k.trim().to_string()) {
    None => old_key,
    Some(k) if k.is_empty() => None,
    Some(k) => Some(k),
  };
  let provider = Provider {
    id: id.to_string(),
    kind: input.kind,
    label: input.label.trim().to_string(),
    base_url,
    key,
    settings: input.settings,
  };
  let shown = ShownProvider::from(&provider);
  match providers.iter_mut().find(|p| p.id == provider.id) {
    Some(p) => *p = provider,
    None => providers.push(provider),
  }
  write_providers(file, &providers)?;
  Ok(shown)
}

fn delete_provider(file: &Path, id: &str) -> Result<()> {
  let _lock = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
  let mut providers = read_providers(file);
  let before = providers.len();
  providers.retain(|p| p.id != id);
  if providers.len() != before {
    write_providers(file, &providers)?;
  }
  Ok(())
}

fn provider_of(id: &str) -> Result<Provider> {
  read_providers(&config_file()?)
    .into_iter()
    .find(|p| p.id == id)
    .ok_or_else(|| format!("No AI provider {id}"))
}

/// The URL of a path of the provider's API, e.g. `/chat/completions`: only
/// under its base URL.
fn url_of(provider: &Provider, path: &str) -> Result<String> {
  if !path.starts_with('/')
    || path.contains("..")
    || path.contains("//")
    || path.contains('#')
    || path.contains('\\')
  {
    return Err(format!("Bad path {path}"));
  }
  Ok(format!("{}{path}", checked_base(&provider.base_url)?))
}

/// The headers of the provider: the key, the version of the API.
fn headers_of(provider: &Provider) -> Vec<(&'static str, String)> {
  let key = provider.key.clone().filter(|k| !k.is_empty());
  match provider.kind.as_str() {
    "anthropic" => {
      let mut headers = vec![("anthropic-version", ANTHROPIC_VERSION.to_string())];
      if let Some(key) = key {
        headers.push(("x-api-key", key));
      }
      headers
    }
    // Brave wants its key in a header of its own; Tavily and SearXNG a bearer
    "search"
      if provider.settings.get("service").and_then(|s| s.as_str())
        == Some("brave") =>
    {
      key
        .map(|key| vec![("x-subscription-token", key)])
        .unwrap_or_default()
    }
    _ => key
      .map(|key| vec![("authorization", format!("Bearer {key}"))])
      .unwrap_or_default(),
  }
}

fn client() -> Result<&'static reqwest::Client> {
  static CLIENT: LazyLock<std::result::Result<reqwest::Client, String>> =
    LazyLock::new(|| {
      crate::http::client_builder()
        .user_agent(concat!("mdsilo/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        // a local model may take long to load and to answer the first token
        .read_timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())
    });
  CLIENT.as_ref().map_err(|e| e.clone())
}

async fn send(
  provider: &Provider,
  method: &str,
  path: &str,
  body: Option<serde_json::Value>,
) -> Result<reqwest::Response> {
  let url = url_of(provider, path)?;
  let mut request = match method {
    "GET" => client()?.get(&url),
    "POST" => client()?.post(&url),
    _ => return Err(format!("Bad method {method}")),
  };
  for (name, value) in headers_of(provider) {
    request = request.header(name, value);
  }
  if let Some(body) = body {
    request = request.json(&body);
  }
  let response = request
    .send()
    .await
    .map_err(|e| format!("{}: {e}", provider.label))?;
  let status = response.status();
  if status.is_success() {
    return Ok(response);
  }
  let text = response.text().await.unwrap_or_default();
  Err(format!(
    "{status}: {}",
    text.chars().take(500).collect::<String>()
  ))
}

/// The text of the bytes read so far that is whole UTF-8; the rest is kept
/// for the next chunk (a character can be cut between two).
fn take_text(buffer: &mut Vec<u8>) -> String {
  let valid = match std::str::from_utf8(buffer) {
    Ok(_) => buffer.len(),
    Err(e) if e.error_len().is_none() => e.valid_up_to(),
    // not UTF-8 at all: replaced, not to stop the stream
    Err(_) => buffer.len(),
  };
  let text = String::from_utf8_lossy(&buffer[..valid]).into_owned();
  buffer.drain(..valid);
  text
}

/// A body of `multipart/form-data`: the text fields, then the file.
fn multipart(
  boundary: &str,
  fields: &serde_json::Map<String, serde_json::Value>,
  file_name: &str,
  file_type: &str,
  bytes: &[u8],
) -> Vec<u8> {
  // no quote or line break in a name: they would end the header
  let clean = |s: &str| s.replace(['"', '\r', '\n'], "_");
  let mut body = Vec::with_capacity(bytes.len() + 512);
  for (name, value) in fields {
    let value = match value {
      serde_json::Value::String(s) => s.clone(),
      other => other.to_string(),
    };
    body.extend_from_slice(
      format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"\r\n\r\n{value}\r\n",
        clean(name)
      )
      .as_bytes(),
    );
  }
  body.extend_from_slice(
    format!(
      "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n",
      clean(file_name),
      clean(file_type)
    )
    .as_bytes(),
  );
  body.extend_from_slice(bytes);
  body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
  body
}

/// What `ai_stream` sends as the answer comes: its text, then its end (sent
/// on the channel, not by the end of the command: the messages of a channel can
/// come after the answer of the command).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum StreamEvent {
  Text { text: String },
  End,
}

// the streams canceled or running, by the id the frontend gave
static CANCELED: LazyLock<Mutex<HashSet<u64>>> = LazyLock::new(Default::default);
static ACTIVE_STREAMS: LazyLock<
  Mutex<HashMap<u64, tauri::async_runtime::JoinHandle<()>>>,
> = LazyLock::new(Default::default);

fn take_canceled(request: u64) -> bool {
  CANCELED
    .lock()
    .map(|mut set| set.remove(&request))
    .unwrap_or(false)
}

struct StreamGuard(u64);
impl Drop for StreamGuard {
  fn drop(&mut self) {
    take_canceled(self.0);
    if let Ok(mut map) = ACTIVE_STREAMS.lock() {
      map.remove(&self.0);
    }
  }
}

#[tauri::command]
pub async fn ai_providers() -> Result<Vec<ShownProvider>> {
  Ok(
    read_providers(&config_file()?)
      .iter()
      .map(ShownProvider::from)
      .collect(),
  )
}

#[tauri::command]
pub async fn ai_save_provider(provider: ProviderInput) -> Result<ShownProvider> {
  save_provider(&config_file()?, provider)
}

#[tauri::command]
pub async fn ai_delete_provider(id: String) -> Result<()> {
  delete_provider(&config_file()?, &id)
}

/// A request answered in JSON, e.g. the models of the provider.
#[tauri::command]
pub async fn ai_fetch(
  provider: String,
  method: String,
  path: String,
  body: Option<serde_json::Value>,
) -> Result<serde_json::Value> {
  let provider = provider_of(&provider)?;
  let response = send(&provider, &method, &path, body).await?;
  response.json().await.map_err(|e| e.to_string())
}

/// A request answered in a stream (server-sent events): the text of it sent
/// to `on_event` as it comes, then `End`, at its end or once canceled by
/// `ai_cancel`; an error is the error of the command.
#[tauri::command]
pub async fn ai_stream(
  provider: String,
  path: String,
  body: serde_json::Value,
  request: u64,
  on_event: Channel<StreamEvent>,
) -> Result<()> {
  let _guard = StreamGuard(request);
  let provider = provider_of(&provider)?;
  if take_canceled(request) {
    return on_event.send(StreamEvent::End).map_err(|e| e.to_string());
  }
  let (tx, mut rx) = tauri::async_runtime::channel::<Result<()>>(1);
  let event_ch = on_event.clone();
  let handle = tauri::async_runtime::spawn(async move {
    let send_text = |text: String| {
      event_ch
        .send(StreamEvent::Text { text })
        .map_err(|e| e.to_string())
    };
    let res: Result<()> = async {
      let mut response = send(&provider, "POST", &path, Some(body)).await?;
      let mut buffer = Vec::new();
      while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if take_canceled(request) {
          break;
        }
        buffer.extend_from_slice(&chunk);
        let text = take_text(&mut buffer);
        if !text.is_empty() {
          send_text(text)?;
        }
      }
      if !buffer.is_empty() {
        send_text(String::from_utf8_lossy(&buffer).into_owned())?;
      }
      Ok(())
    }
    .await;
    let _ = tx.send(res).await;
  });
  if let Ok(mut map) = ACTIVE_STREAMS.lock() {
    map.insert(request, handle);
  }
  if take_canceled(request) {
    if let Ok(mut map) = ACTIVE_STREAMS.lock()
      && let Some(h) = map.remove(&request)
    {
      h.abort();
    }
    return on_event.send(StreamEvent::End).map_err(|e| e.to_string());
  }
  match rx.recv().await {
    Some(Ok(())) | None => {
      on_event.send(StreamEvent::End).map_err(|e| e.to_string())
    }
    Some(Err(e)) => Err(e),
  }
}

/// A file sent to the provider as `multipart/form-data` (e.g. audio to
/// `/audio/transcriptions`), answered in JSON. The file is the raw body of
/// the request; the rest in its headers: `x-provider`, `x-path`, `x-fields`
/// (a JSON object), `x-file-name`, `x-file-type`.
#[tauri::command]
pub async fn ai_upload(
  request: tauri::ipc::Request<'_>,
) -> Result<serde_json::Value> {
  let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
    return Err("The file is wanted as the raw body".into());
  };
  let header = |name: &str| {
    request
      .headers()
      .get(name)
      .and_then(|v| v.to_str().ok())
      .map(|v| {
        percent_encoding::percent_decode_str(v)
          .decode_utf8_lossy()
          .into_owned()
      })
      .unwrap_or_default()
  };
  let provider = provider_of(&header("x-provider"))?;
  let path = header("x-path");
  let fields: serde_json::Map<String, serde_json::Value> =
    serde_json::from_str(&header("x-fields")).unwrap_or_default();
  let file_name = header("x-file-name");
  let file_type = header("x-file-type");
  let boundary = format!("mdsilo{:x}", rand_boundary());
  let body = multipart(
    &boundary,
    &fields,
    if file_name.is_empty() {
      "audio"
    } else {
      &file_name
    },
    if file_type.is_empty() {
      "application/octet-stream"
    } else {
      &file_type
    },
    bytes,
  );
  let url = url_of(&provider, &path)?;
  let mut req = client()?
    .post(&url)
    .header(
      "content-type",
      format!("multipart/form-data; boundary={boundary}"),
    )
    .body(body);
  for (name, value) in headers_of(&provider) {
    req = req.header(name, value);
  }
  let response = req
    .send()
    .await
    .map_err(|e| format!("{}: {e}", provider.label))?;
  let status = response.status();
  let text = response.text().await.map_err(|e| e.to_string())?;
  if !status.is_success() {
    return Err(format!(
      "{status}: {}",
      text.chars().take(500).collect::<String>()
    ));
  }
  serde_json::from_str(&text).map_err(|e| format!("Not JSON: {e}"))
}

/// A boundary not in the file, most likely: of the time and a counter.
fn rand_boundary() -> u128 {
  use std::sync::atomic::{AtomicU64, Ordering};
  static COUNT: AtomicU64 = AtomicU64::new(0);
  let nanos = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|d| d.as_nanos())
    .unwrap_or_default();
  nanos ^ ((COUNT.fetch_add(1, Ordering::Relaxed) as u128) << 64)
}

/// Stop a stream of `ai_stream` immediately.
#[tauri::command]
pub fn ai_cancel(request: u64) {
  let aborted = ACTIVE_STREAMS
    .lock()
    .ok()
    .and_then(|mut map| map.remove(&request))
    .map(|h| h.abort())
    .is_some();
  if !aborted && let Ok(mut set) = CANCELED.lock() {
    if set.len() > 512 {
      set.clear();
    }
    set.insert(request);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn temp_file(name: &str) -> PathBuf {
    let dir =
      std::env::temp_dir().join(format!("mdsilo-ai-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("ai-config.json")
  }

  fn input(key: Option<&str>) -> ProviderInput {
    ProviderInput {
      id: "p1".into(),
      kind: "openai".into(),
      label: "Local".into(),
      base_url: "http://localhost:11434/v1/".into(),
      key: key.map(String::from),
      settings: serde_json::json!({ "chatModel": "llama3" }),
    }
  }

  #[test]
  fn saves_keeps_and_forgets_the_key() {
    let file = temp_file("key");
    let shown = save_provider(&file, input(Some("secret"))).unwrap();
    assert!(shown.has_key);
    assert_eq!(shown.base_url, "http://localhost:11434/v1");
    // the key is never in what is shown
    assert!(!serde_json::to_string(&shown).unwrap().contains("secret"));

    // none on same origin: kept
    save_provider(&file, input(None)).unwrap();
    assert_eq!(read_providers(&file)[0].key.as_deref(), Some("secret"));
    // none on a different origin: dropped, never sent to another host
    let mut other_host = input(None);
    other_host.base_url = "https://other.example.com/v1".into();
    let shown = save_provider(&file, other_host).unwrap();
    assert!(!shown.has_key);
    assert_eq!(read_providers(&file)[0].key, None);
    // restore key and forget with empty string
    save_provider(&file, input(Some("secret"))).unwrap();
    let shown = save_provider(&file, input(Some(""))).unwrap();
    assert!(!shown.has_key);
    assert_eq!(read_providers(&file)[0].key, None);
    assert_eq!(read_providers(&file).len(), 1);

    delete_provider(&file, "p1").unwrap();
    assert!(read_providers(&file).is_empty());
  }

  #[test]
  fn refuses_bad_providers() {
    let file = temp_file("bad");
    let mut bad = input(None);
    bad.kind = "other".into();
    assert!(save_provider(&file, bad).is_err());
    let mut bad = input(None);
    bad.base_url = "file:///etc".into();
    assert!(save_provider(&file, bad).is_err());
    let mut bad = input(None);
    bad.base_url = "https://a.com/v1?x=1".into();
    assert!(save_provider(&file, bad).is_err());
    let mut bad = input(None);
    bad.id = " ".into();
    assert!(save_provider(&file, bad).is_err());
  }

  #[test]
  fn sends_only_under_the_base_url() {
    let p = Provider {
      id: "p".into(),
      kind: "openai".into(),
      label: "P".into(),
      base_url: "https://api.example.com/v1".into(),
      key: Some("k".into()),
      settings: serde_json::Value::Null,
    };
    assert_eq!(
      url_of(&p, "/chat/completions").unwrap(),
      "https://api.example.com/v1/chat/completions"
    );
    for bad in ["chat", "/../x", "//evil.com/x", "/x#y", "/a://b", "/a\\b"] {
      assert!(url_of(&p, bad).is_err(), "{bad}");
    }
  }

  #[test]
  fn headers_by_kind() {
    let mut p = Provider {
      id: "p".into(),
      kind: "openai".into(),
      label: "P".into(),
      base_url: "https://a.com".into(),
      key: Some("k".into()),
      settings: serde_json::Value::Null,
    };
    assert_eq!(
      headers_of(&p),
      vec![("authorization", "Bearer k".to_string())]
    );
    p.kind = "anthropic".into();
    assert_eq!(
      headers_of(&p),
      vec![
        ("anthropic-version", ANTHROPIC_VERSION.to_string()),
        ("x-api-key", "k".to_string())
      ]
    );
    p.kind = "search".into();
    p.settings = serde_json::json!({ "service": "brave" });
    assert_eq!(
      headers_of(&p),
      vec![("x-subscription-token", "k".to_string())]
    );
    p.settings = serde_json::json!({ "service": "tavily" });
    assert_eq!(
      headers_of(&p),
      vec![("authorization", "Bearer k".to_string())]
    );
    p.kind = "openai".into();
    p.key = None;
    assert!(headers_of(&p).is_empty());
  }

  #[test]
  fn keeps_a_character_cut_between_chunks() {
    let bytes = "a中".as_bytes();
    let mut buffer = bytes[..2].to_vec();
    assert_eq!(take_text(&mut buffer), "a");
    assert_eq!(buffer.len(), 1);
    buffer.extend_from_slice(&bytes[2..]);
    assert_eq!(take_text(&mut buffer), "中");
    assert!(buffer.is_empty());
  }

  #[test]
  fn stream_events_as_the_frontend_reads_them() {
    let text = StreamEvent::Text { text: "hi".into() };
    assert_eq!(
      serde_json::to_string(&text).unwrap(),
      r#"{"type":"text","text":"hi"}"#
    );
    assert_eq!(
      serde_json::to_string(&StreamEvent::End).unwrap(),
      r#"{"type":"end"}"#
    );
  }

  #[test]
  fn multipart_body() {
    let mut fields = serde_json::Map::new();
    fields.insert("model".into(), serde_json::json!("whisper-1"));
    fields.insert("n\"x".into(), serde_json::json!(2));
    let body = multipart("B", &fields, "a\".mp3", "audio/mpeg", b"DATA");
    let text = String::from_utf8(body).unwrap();
    assert_eq!(
      text,
      "--B\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nwhisper-1\r\n\
       --B\r\nContent-Disposition: form-data; name=\"n_x\"\r\n\r\n2\r\n\
       --B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a_.mp3\"\r\nContent-Type: audio/mpeg\r\n\r\nDATA\r\n--B--\r\n"
    );
  }

  #[test]
  fn cancel_is_taken_once() {
    ai_cancel(42);
    assert!(take_canceled(42));
    assert!(!take_canceled(42));
  }
}
