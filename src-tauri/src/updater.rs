//! The self updater: a new version from the GitHub releases.
//!
//! tauri-plugin-updater asks the endpoint of tauri.conf.json (`plugins.updater`)
//! for the manifest of the latest release, `latest.json`, made by
//! scripts/updater-json.mjs in .github/workflows/release.yml; the download is
//! checked against the public key there, the private key signs it in the
//! release. The frontend is src/shell/updater.ts.
//!
//! `update_check` keeps the update found, `update_install` downloads it (with
//! `update-progress` events), installs it and restarts the app; on Windows the
//! installer closes the app itself. On Android the plugin does nothing: the APK
//! is downloaded and checked here (update_apk.rs), then the installer of the
//! system asks the user and closes the app.

// iOS: only the commands are there, which find no update
#![cfg_attr(target_os = "ios", allow(dead_code))]

use serde::Serialize;
use std::sync::Mutex;

/// the update found by the last check, to install
#[derive(Default)]
pub struct PendingUpdate(
  #[cfg(desktop)] Mutex<Option<tauri_plugin_updater::Update>>,
  #[cfg(target_os = "android")] Mutex<Option<crate::update_apk::Update>>,
  #[cfg(target_os = "ios")] Mutex<Option<()>>,
);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
  pub version: String,
  pub current_version: String,
  /// RFC 3339
  pub date: Option<String>,
  pub notes: Option<String>,
  /// installed in place: false when not run from an installed bundle (a dev
  /// build), as the updater would then write over the binary run
  pub can_install: bool,
}

#[derive(Serialize, Clone)]
pub struct Progress {
  pub downloaded: u64,
  pub total: Option<u64>,
}

pub const PROGRESS_EVENT: &str = "update-progress";

/// The bundle this runs from can be updated in place.
#[cfg(desktop)]
fn can_install() -> bool {
  !cfg!(debug_assertions) && tauri::utils::platform::bundle_type().is_some()
}

#[cfg(target_os = "android")]
async fn can_install() -> bool {
  !cfg!(debug_assertions)
    && tauri::async_runtime::spawn_blocking(crate::android::can_update)
      .await
      .unwrap_or(false)
}

/// A setting of the updater in tauri.conf.json, as the plugin reads it.
#[cfg(target_os = "android")]
fn setting(app: &tauri::AppHandle, pointer: &str) -> Result<String, String> {
  app
    .config()
    .plugins
    .0
    .get("updater")
    .and_then(|updater| updater.pointer(pointer)?.as_str())
    .map(str::to_string)
    .ok_or_else(|| format!("no {pointer} of the updater"))
}

/// more is no manifest, or no APK of the app (some 40 MB): all is in memory
#[cfg(target_os = "android")]
const MAX_MANIFEST: u64 = 1 << 20;
#[cfg(target_os = "android")]
const MAX_APK: u64 = 256 << 20;

#[cfg(target_os = "android")]
async fn fetch(
  url: &str,
  max: u64,
  mut on_chunk: impl FnMut(u64, Option<u64>),
) -> Result<Vec<u8>, String> {
  let error = |e: reqwest::Error| e.to_string();
  let mut response = crate::http::client_builder()
    .connect_timeout(std::time::Duration::from_secs(15))
    .read_timeout(std::time::Duration::from_secs(60))
    // the redirects too
    .https_only(true)
    .build()
    .map_err(error)?
    .get(url)
    .send()
    .await
    .and_then(|r| r.error_for_status())
    .map_err(error)?;
  let total = response.content_length();
  let too_big = || format!("{url} is too big");
  if total.is_some_and(|total| total > max) {
    return Err(too_big());
  }
  // the size told is not trusted beyond that of a usual APK
  let mut data = Vec::with_capacity(total.unwrap_or(0).min(64 << 20) as usize);
  while let Some(chunk) = response.chunk().await.map_err(error)? {
    if (data.len() + chunk.len()) as u64 > max {
      return Err(too_big());
    }
    data.extend_from_slice(&chunk);
    on_chunk(data.len() as u64, total);
  }
  Ok(data)
}

/// Emits the progress: an event per percent, or per MB when the size is not known.
#[cfg(not(target_os = "ios"))]
fn progress_of(app: &tauri::AppHandle) -> impl FnMut(u64, Option<u64>) + use<> {
  use tauri::Emitter;
  let app = app.clone();
  let mut last_step: u64 = u64::MAX;
  move |downloaded, total| {
    let step = match total {
      Some(total) if total > 0 => downloaded * 100 / total,
      _ => downloaded >> 20,
    };
    if step != last_step {
      last_step = step;
      let _ = app.emit(PROGRESS_EVENT, Progress { downloaded, total });
    }
  }
}

/// The newer version on GitHub, if any.
#[tauri::command]
pub async fn update_check(
  app: tauri::AppHandle,
  pending: tauri::State<'_, PendingUpdate>,
) -> Result<Option<UpdateInfo>, String> {
  #[cfg(desktop)]
  {
    use tauri_plugin_updater::UpdaterExt;
    let update = app
      .updater()
      .map_err(|e| e.to_string())?
      .check()
      .await
      .map_err(|e| e.to_string())?;
    let info = update.as_ref().map(|u| UpdateInfo {
      version: u.version.clone(),
      current_version: u.current_version.clone(),
      date: u.date.and_then(|d| {
        chrono::DateTime::from_timestamp(d.unix_timestamp(), 0)
          .map(|d| d.to_rfc3339())
      }),
      notes: u.body.clone(),
      can_install: can_install(),
    });
    *pending.0.lock().map_err(|e| e.to_string())? = update;
    Ok(info)
  }
  #[cfg(target_os = "android")]
  {
    let endpoint = setting(&app, "/endpoints/0")?;
    let manifest = fetch(&endpoint, MAX_MANIFEST, |_, _| {}).await?;
    let can_install = can_install().await;
    let current = &app.package_info().version;
    let update =
      crate::update_apk::update_in(&manifest, current, std::env::consts::ARCH)?;
    let info = update.as_ref().map(|u| UpdateInfo {
      version: u.version.clone(),
      current_version: current.to_string(),
      date: u.date.clone(),
      notes: u.notes.clone(),
      can_install,
    });
    *pending.0.lock().map_err(|e| e.to_string())? = update;
    Ok(info)
  }
  #[cfg(target_os = "ios")]
  {
    let _ = (app, pending);
    Ok(None)
  }
}

/// Download and install the update of the last check, then restart. Android:
/// returns once the installer asks the user, who may still refuse.
#[tauri::command]
pub async fn update_install(
  app: tauri::AppHandle,
  pending: tauri::State<'_, PendingUpdate>,
) -> Result<(), String> {
  #[cfg(desktop)]
  {
    if !can_install() {
      return Err("this build cannot update itself".into());
    }
    let update = pending
      .0
      .lock()
      .map_err(|e| e.to_string())?
      .take()
      .ok_or("no update to install, check first")?;

    let mut downloaded: u64 = 0;
    let mut progress = progress_of(&app);
    let result = update
      .download_and_install(
        |chunk, total| {
          downloaded += chunk as u64;
          progress(downloaded, total);
        },
        || {},
      )
      .await;
    if let Err(e) = result {
      // Put the pending update back so transient download failures can be retried
      if let Ok(mut slot) = pending.0.lock()
        && slot.is_none()
      {
        *slot = Some(update);
      }
      return Err(e.to_string());
    }
    app.restart();
  }
  #[cfg(target_os = "android")]
  {
    if !can_install().await {
      return Err("this build cannot update itself".into());
    }
    // kept: the user may refuse the installer, and update later
    let update = pending
      .0
      .lock()
      .map_err(|e| e.to_string())?
      .clone()
      .ok_or("no update to install, check first")?;
    let apk = fetch(&update.package.url, MAX_APK, progress_of(&app)).await?;
    let pubkey = setting(&app, "/pubkey")?;
    tauri::async_runtime::spawn_blocking(move || {
      crate::update_apk::verify(&apk, &update.package.signature, &pubkey)?;
      crate::android::install(&apk)
    })
    .await
    .map_err(|e| e.to_string())?
  }
  #[cfg(target_os = "ios")]
  {
    let _ = (app, pending);
    Err("no updates here".into())
  }
}
