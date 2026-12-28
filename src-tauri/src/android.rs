//! What Android needs of its own: the dirs of the app (see app_dirs.rs), known
//! before anything looks for them, and the parts only the system can do (the
//! files behind `content://` URIs, opening links, the colors of the bars), by
//! the plugins in gen/android: HostPlugin.kt, StoragePlugin.kt, SpeechPlugin.kt.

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
  /// the data: the database, secrets, settings; private
  files: PathBuf,
  /// private
  cache: PathBuf,
  /// in the dir of the app: without the access to all files
  private_workspace: PathBuf,
}

static DIRS: OnceLock<Dirs> = OnceLock::new();
static HOST: OnceLock<PluginHandle<Wry>> = OnceLock::new();
static STORAGE: OnceLock<PluginHandle<Wry>> = OnceLock::new();
static SPEECH: OnceLock<PluginHandle<Wry>> = OnceLock::new();

/// Ask for the dirs of the app. Called first thing in `run()`. They are not set
/// as env variables (HOME, XDG_...): the threads of the Java VM run already, and
/// may read the env meanwhile.
///
/// - data: `files/mdsilo`
/// - cache: `cache/`
/// - the workspace without the access to all files:
///   `Android/data/<app>/files/Documents/mdSilo`, deleted with the app
pub fn init_dirs() {
  let (files, cache, documents) =
    app_dirs().expect("Error on getting the dirs of the app");
  clean_cache(&cache);
  let private_workspace = documents.unwrap_or_else(|| files.clone()).join(WORKSPACE);
  let _ = DIRS.set(Dirs {
    files,
    cache,
    private_workspace,
  });
}

/// As `dirs` has them, see app_dirs.rs.
pub fn data_local_dir() -> Option<PathBuf> {
  DIRS.get().map(|d| d.files.clone())
}
pub fn cache_dir() -> Option<PathBuf> {
  DIRS.get().map(|d| d.cache.clone())
}
pub fn home_dir() -> Option<PathBuf> {
  data_local_dir()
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

/// Files picked, updates downloaded and temp files left before are not needed
/// any more. On startup, before the page can ask for new ones.
fn clean_cache(cache: &Path) {
  for dir in [PICKED, UPDATE, TEMP] {
    let _ = std::fs::remove_dir_all(cache.join(dir));
  }
}

/// A new path for a temp file, to remove after use.
fn temp_file(name: &str) -> Result<PathBuf, String> {
  let dir = DIRS.get().ok_or("No cache dir")?.cache.join(TEMP);
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  Ok(dir.join(format!("{}-{name}", unique())))
}

const PACKAGE: &str = "com.mdsilo.app";
const WORKSPACE: &str = "mdSilo";
/// dirs in the cache; `picked` and `update` are shared by file_paths.xml
const PICKED: &str = "picked";
const UPDATE: &str = "update";
const TEMP: &str = "tmp";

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

/// `ask` waits for the answer of the system: not on a thread of the async runtime.
async fn blocking<T: Send + 'static>(
  f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(f)
    .await
    .map_err(|e| e.to_string())?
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
  let path = temp_file("save")?;
  let written = std::fs::write(&path, data)
    .map_err(|e| e.to_string())
    .and_then(|_| call("writeUri", Args { uri, path: &path }));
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

/// The files behind the URIs picked, in the same order. Those to copy only if of
/// the `extensions`, if any is given: a wrong one may be a big download.
#[tauri::command]
pub async fn android_picked(
  uris: Vec<String>,
  extensions: Vec<String>,
) -> Result<Vec<Picked>, String> {
  #[derive(Serialize)]
  struct Args<'a> {
    uri: &'a str,
    dir: &'a Path,
    extensions: &'a [String],
  }
  blocking(move || {
    let cache = &DIRS.get().ok_or("No cache dir")?.cache;
    uris
      .iter()
      .filter_map(|uri| {
        if let Some(path) = path_of(uri) {
          return Some(Ok(Picked {
            path,
            copied: false,
          }));
        }
        // a dir each: two files picked may have the same name
        let dir = cache.join(PICKED).join(unique());
        let args = Args {
          uri,
          dir: &dir,
          extensions: &extensions,
        };
        let copied = std::fs::create_dir_all(&dir)
          .map_err(|e| e.to_string())
          .and_then(|_| call("copyIn", args))
          .and_then(|_| std::fs::read_dir(&dir).map_err(|e| e.to_string()))
          // none if of another type
          .map(|mut entries| entries.find_map(|entry| Some(entry.ok()?.path())));
        if !matches!(copied, Ok(Some(_))) {
          let _ = std::fs::remove_dir_all(&dir);
        }
        copied
          .map(|path| {
            Some(Picked {
              path: path?,
              copied: true,
            })
          })
          .transpose()
      })
      .collect()
  })
  .await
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
  blocking(|| storage_of(ask(&STORAGE, "state", ())?)).await
}

/// The folder can be read: Android refuses some, as `Android/data`, also with
/// the access to all files, and `list_directory` shows them as empty ones.
#[tauri::command]
pub async fn android_can_read_dir(dir: PathBuf) -> Result<bool, String> {
  blocking(move || Ok(std::fs::read_dir(dir).is_ok())).await
}

/// Ask the user for the access to all files, a page of the system's settings:
/// returns once they are back.
#[tauri::command]
pub async fn android_request_storage() -> Result<Storage, String> {
  blocking(|| storage_of(ask(&STORAGE, "request", ())?)).await
}

/// The default workspace, created if missing: `Documents/mdSilo` of the
/// device, kept when the app is uninstalled; in the dir of the app without the
/// access. Notes made there before the access was given are copied out of it.
#[tauri::command]
pub async fn android_workspace() -> Result<PathBuf, String> {
  blocking(|| {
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
}

/// The voices on the device of its speech engine, see tts/android.rs.
pub fn voices() -> Result<Vec<crate::tts::Voice>, String> {
  #[derive(Deserialize)]
  struct Voices {
    voices: Vec<crate::tts::Voice>,
  }
  ask::<Voices>(&SPEECH, "voices", ()).map(|v| v.voices)
}

/// The speech of the text, a WAV file in the temp dir: to move or remove.
pub fn synthesize(
  text: &str,
  voice: Option<&str>,
  lang: Option<&str>,
) -> Result<PathBuf, String> {
  #[derive(Serialize)]
  struct Args<'a> {
    text: &'a str,
    voice: Option<&'a str>,
    lang: Option<&'a str>,
    path: &'a Path,
  }
  let path = temp_file("speech.wav")?;
  let args = Args {
    text,
    voice,
    lang,
    path: &path,
  };
  if let Err(e) = ask::<IgnoredAny>(&SPEECH, "synthesize", args) {
    let _ = std::fs::remove_file(&path);
    return Err(e);
  }
  Ok(path)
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
  let path = dir.join("mdsilo.apk");
  // at once: the installer may still be reading the one before
  crate::atomic::write_atomic(&path, apk).map_err(|e| e.to_string())?;
  call("install", Args { path: &path })
}

/// The bars of the system in the color of the theme, `#rrggbb`.
#[tauri::command]
pub async fn android_bar_color(color: String) -> Result<(), String> {
  #[derive(Serialize)]
  struct Args {
    color: String,
  }
  blocking(|| call("barColor", Args { color })).await
}
