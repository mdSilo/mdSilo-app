//! Android: the speech engine of the system (`TextToSpeech`), chosen in its
//! settings, with its voices on the device; the audio is a WAV file, made by
//! SpeechPlugin.kt in gen/android.

use super::{Config, Engine, EngineInfo, Kind, Result, SpeakOptions, Voice};
use crate::android;
use std::path::PathBuf;

pub struct Android;

impl Engine for Android {
  fn info(&self) -> EngineInfo {
    EngineInfo {
      id: "system",
      name: "System (Android)",
      kind: Kind::Audio,
      // the voices which need the network are left out
      online: false,
      fields: vec![],
    }
  }

  fn available(&self, _: &Config) -> bool {
    android::voices().is_ok_and(|v| !v.is_empty())
  }

  fn voices(&self, _: &Config) -> Result<Vec<Voice>> {
    android::voices()
  }

  fn synthesize_file(
    &self,
    text: &str,
    options: &SpeakOptions,
    _: &Config,
  ) -> Result<Option<(PathBuf, &'static str)>> {
    let path =
      android::synthesize(text, options.voice.as_deref(), options.lang.as_deref())
        .map_err(|e| format!("The speech of Android: {e}"))?;
    Ok(Some((path, "wav")))
  }
}
