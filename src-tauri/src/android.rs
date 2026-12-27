//! What Android needs of its own: the dirs of the app, set before anything
//! looks for them, and the parts only the system can do (the files behind
//! `content://` URIs, opening links, the colors of the bars), by the
//! plugins in gen/android: HostPlugin.kt, StoragePlugin.kt, SpeechPlugin.kt.

use jni::JavaVM;
use jni::objects::{JObject, JString, JValue};
use serde::de::{DeserializeOwned, IgnoredAny};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::Wry;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};

struct Dirs {
  cache: PathBuf,
  /// in the dir of the app: without the access to all files
  private_workspace: PathBuf,
}

static DIRS: OnceLock<Dirs> = OnceLock::new();
static HOST: OnceLock<PluginHandle<Wry>> = OnceLock::new();
static STORAGE: OnceLock<PluginHandle<Wry>> = OnceLock::new();
static SPEECH: OnceLock<PluginHandle<Wry>> = OnceLock::new();

/// Point the env variables which `dirs` and `temp_dir` read to the dirs of the
/// app: Android sets none of them. Called first thing in `run()`.
///
/// - data (the database, secrets, settings): `files/mdsilo`, private
/// - cache: `cache/`, private
/// - the workspace without the access to all files:
///   `Android/data/<app>/files/Documents/mdSilo`, deleted with the app
pub fn init_dirs() {
  let (files, cache, documents) =
    app_dirs().expect("Error on getting the dirs of the app");
  // SAFETY: nothing of the app runs yet, no other thread of it reads the env
  unsafe {
    std::env::set_var("HOME", &files);
    std::env::set_var("XDG_DATA_HOME", &files);
    std::env::set_var("XDG_CONFIG_HOME", &files);
    std::env::set_var("XDG_CACHE_HOME", &cache);
    std::env::set_var("TMPDIR", &cache);
  }
  clean_cache(&cache);
  let private_workspace = documents.unwrap_or(files).join(WORKSPACE);
  let _ = DIRS.set(Dirs {
    cache,
    private_workspace,
  });
}

type AppDirs = (PathBuf, PathBuf, Option<PathBuf>);

fn app_dirs() -> jni::errors::Result<AppDirs> {
  let context = ndk_context::android_context();
  // SAFETY: tao sets both before the entry point of the app is called, and
  // keeps them as long as the process lives
  let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }?;
  let context = unsafe { JObject::from_raw(context.context().cast()) };
  let mut env = vm.attach_current_thread()?;

  let files = env
    .call_method(&context, "getFilesDir", "()Ljava/io/File;", &[])?
    .l()?;
  let cache = env
    .call_method(&context, "getCacheDir", "()Ljava/io/File;", &[])?
    .l()?;
  let kind = JObject::from(env.new_string("Documents")?);
  let documents = env
    .call_method(
      &context,
      "getExternalFilesDir",
      "(Ljava/lang/String;)Ljava/io/File;",
      &[JValue::Object(&kind)],
    )?
    .l()?;

  let mut path_of = |file: JObject| -> jni::errors::Result<PathBuf> {
    let path = env
      .call_method(&file, "getAbsolutePath", "()Ljava/lang/String;", &[])?
      .l()?;
    let path = JString::from(path);
    let path: String = env.get_string(&path)?.into();
    Ok(PathBuf::from(path))
  };
  Ok((
    path_of(files)?,
    path_of(cache)?,
    // none while the shared storage is not mounted
    if documents.is_null() {
      None
    } else {
      Some(path_of(documents)?)
    },
  ))
}

/// The plugins of gen/android. One of Tauri's for each: it calls a class by the
/// name of the plugin, the last one registered.
pub fn plugins() -> [TauriPlugin<Wry>; 3] {
  let plugin = |name, class, handle: &'static OnceLock<PluginHandle<Wry>>| {
    Builder::new(name)
      .setup(move |_, api| {
        let _ = handle.set(api.register_android_plugin(PACKAGE, class)?);
        Ok(())
      })
      .build()
  };
  [
    plugin("host", "HostPlugin", &HOST),
    plugin("storage", "StoragePlugin", &STORAGE),
    plugin("speech", "SpeechPlugin", &SPEECH),
  ]
}

/// Files picked and updates downloaded before are not needed any more. On
/// startup, before the page can ask for new ones.
fn clean_cache(cache: &Path) {
  for dir in [PICKED, UPDATE] {
    let _ = std::fs::remove_dir_all(cache.join(dir));
  }
}

const PACKAGE: &str = "com.mdsilo.app";
const WORKSPACE: &str = "mdSilo";
/// dirs in the cache; `update` is shared by file_paths.xml
const PICKED: &str = "picked";
const UPDATE: &str = "update";

fn ask<T: DeserializeOwned>(
  plugin: &OnceLock<PluginHandle<Wry>>,
  command: &str,
  args: impl Serialize,
) -> Result<T, String> {
  plugin
    .get()
    .ok_or("The app is not ready")?
    .run_mobile_plugin(command, args)
    .map_err(|e| e.to_string())
}

fn call(command: &str, args: impl Serialize) -> Result<(), String> {
  ask::<IgnoredAny>(&HOST, command, args).map(|_| ())
}

fn unique() -> String {
  static SEQ: AtomicU64 = AtomicU64::new(0);
  let millis = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map_or(0, |d| d.as_millis());
  format!("{millis}-{}", SEQ.fetch_add(1, Ordering::Relaxed))
}

/// A file picked is a `content://` URI, not a path.
pub fn is_content_uri(path: &str) -> bool {
  path.starts_with("content://")
}

/// Write to the file the user created in the save dialog.
pub fn write_uri(uri: &str, data: &[u8]) -> Result<(), String> {
  #[derive(Serialize)]
  struct Args<'a> {
    uri: &'a str,
    path: &'a Path,
  }
  let cache = &DIRS.get().ok_or("No cache dir")?.cache;
  let path = cache.join(format!("save-{}", unique()));
  std::fs::write(&path, data).map_err(|e| e.to_string())?;
  let written = call("writeUri", Args { uri, path: &path });
  let _ = std::fs::remove_file(&path);
  written
}

/// Open a link in its app, or a file (shared read-only) in one for its type.
pub fn open(target: &str) -> Result<(), String> {
  #[derive(Serialize)]
  struct Args<'a> {
    target: &'a str,
  }
  call("open", Args { target })
}

/// The print dialog of the system, to save as a PDF too.
pub fn print() -> Result<(), String> {
  call("print", ())
}

/// A file picked: itself, to edit in place, or a copy in the cache if it is not
/// on the device (e.g. in a cloud) or the app may not write it.
#[derive(Serialize)]
pub struct Picked {
  path: PathBuf,
  copied: bool,
}

fn path_of(uri: &str) -> Option<PathBuf> {
  #[derive(Serialize)]
  struct Args<'a> {
    uri: &'a str,
  }
  #[derive(Deserialize)]
  struct Found {
    path: Option<PathBuf>,
  }
  ask::<Found>(&STORAGE, "pathOf", Args { uri }).ok()?.path
}

/// The files behind the URIs picked, in the same order.
#[tauri::command]
pub async fn android_picked(uris: Vec<String>) -> Result<Vec<Picked>, String> {
  #[derive(Serialize)]
  struct Args<'a> {
    uri: &'a str,
    dir: &'a Path,
  }
  tauri::async_runtime::spawn_blocking(move || {
    let cache = &DIRS.get().ok_or("No cache dir")?.cache;
    uris
      .iter()
      .map(|uri| {
        if let Some(path) = path_of(uri) {
          return Ok(Picked {
            path,
            copied: false,
          });
        }
        // a dir each: two files picked may have the same name
        let dir = cache.join(PICKED).join(unique());
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        call("copyIn", Args { uri, dir: &dir })?;
        std::fs::read_dir(&dir)
          .map_err(|e| e.to_string())?
          .find_map(|entry| {
            Some(Picked {
              path: entry.ok()?.path(),
              copied: true,
            })
          })
          .ok_or_else(|| format!("Can't read {uri}"))
      })
      .collect()
  })
  .await
  .map_err(|e| e.to_string())?
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Volume {
  name: String,
  path: PathBuf,
}

#[derive(Deserialize)]
struct Access {
  granted: bool,
  volumes: Vec<Volume>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Storage {
  /// the files of the device can be accessed by their paths
  granted: bool,
  /// the storage of the device, then e.g. an SD card
  volumes: Vec<Volume>,
  /// the workspace without the access
  private_workspace: PathBuf,
}

fn storage_of(access: Access) -> Result<Storage, String> {
  Ok(Storage {
    granted: access.granted,
    volumes: access.volumes,
    private_workspace: DIRS.get().ok_or("No dirs")?.private_workspace.clone(),
  })
}

#[tauri::command]
pub async fn android_storage() -> Result<Storage, String> {
  storage_of(ask(&STORAGE, "state", ())?)
}

/// Ask the user for the access to all files, a page of the system's settings:
/// returns once they are back.
#[tauri::command]
pub async fn android_request_storage() -> Result<Storage, String> {
  tauri::async_runtime::spawn_blocking(|| storage_of(ask(&STORAGE, "request", ())?))
    .await
    .map_err(|e| e.to_string())?
}

/// The default workspace, created if missing: `Documents/mdSilo` of the
/// device, kept when the app is uninstalled; in the dir of the app without the
/// access. Notes made there before the access was given are copied out of it.
#[tauri::command]
pub async fn android_workspace() -> Result<PathBuf, String> {
  tauri::async_runtime::spawn_blocking(|| {
    let access: Access = ask(&STORAGE, "state", ())?;
    let private = &DIRS.get().ok_or("No dirs")?.private_workspace;
    let dir = match access.volumes.first() {
      Some(shared) if access.granted => {
        let documents = shared.path.join("Documents");
        crate::files::move_out(private, &documents.join(WORKSPACE))
          .map_err(|e| format!("Can't copy the notes out of {private:?}: {e}"))?
      }
      _ => private.clone(),
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
  })
  .await
  .map_err(|e| e.to_string())?
}

/// A folder with all the files of the device, or above it.
pub fn is_shared_root(dir: &Path) -> bool {
  let named = dir.components().count();
  // /storage/emulated/0, /storage/<SD card>
  dir.starts_with("/storage/emulated") && named <= 4
    || dir.starts_with("/storage")
      && !dir.starts_with("/storage/emulated")
      && named <= 3
}

/// The voices on the device of its speech engine, see tts/android.rs.
pub fn voices() -> Result<Vec<crate::tts::Voice>, String> {
  #[derive(Deserialize)]
  struct Voices {
    voices: Vec<crate::tts::Voice>,
  }
  ask::<Voices>(&SPEECH, "voices", ()).map(|v| v.voices)
}

/// The speech of the text, a WAV file.
pub fn synthesize(
  text: &str,
  voice: Option<&str>,
  lang: Option<&str>,
) -> Result<Vec<u8>, String> {
  #[derive(Serialize)]
  struct Args<'a> {
    text: &'a str,
    voice: Option<&'a str>,
    lang: Option<&'a str>,
    path: &'a Path,
  }
  let cache = &DIRS.get().ok_or("No cache dir")?.cache;
  let path = cache.join(format!("speech-{}.wav", unique()));
  let args = Args {
    text,
    voice,
    lang,
    path: &path,
  };
  let made = ask::<IgnoredAny>(&SPEECH, "synthesize", args)
    .and_then(|_| std::fs::read(&path).map_err(|e| e.to_string()));
  let _ = std::fs::remove_file(&path);
  made
}

/// The app is not updated by a store.
pub fn can_update() -> bool {
  #[derive(Deserialize)]
  struct Can {
    can: bool,
  }
  ask::<Can>(&HOST, "canUpdate", ()).is_ok_and(|c| c.can)
}

/// Install the APK, its signature checked: the system asks the user.
pub fn install(apk: &[u8]) -> Result<(), String> {
  #[derive(Serialize)]
  struct Args<'a> {
    path: &'a Path,
  }
  let dir = DIRS.get().ok_or("No cache dir")?.cache.join(UPDATE);
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let path = dir.join("mdsilo.apk");
  std::fs::write(&path, apk).map_err(|e| e.to_string())?;
  call("install", Args { path: &path })
}

/// The bars of the system in the color of the theme, `#rrggbb`.
#[tauri::command]
pub async fn android_bar_color(color: String) -> Result<(), String> {
  #[derive(Serialize)]
  struct Args {
    color: String,
  }
  call("barColor", Args { color })
}
