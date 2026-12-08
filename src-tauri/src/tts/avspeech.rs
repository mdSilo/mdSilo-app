//! macOS: AVSpeechSynthesizer, in the app: the voices of the system,
//! Enhanced and Premium ones downloaded in System Settings too. The audio of
//! an utterance is written to buffers (`writeUtterance:toBufferCallback:`),
//! made a WAV here.

use std::ptr::NonNull;
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2_avf_audio::{
  AVAudioBuffer, AVAudioCommonFormat, AVAudioPCMBuffer, AVSpeechSynthesisVoice,
  AVSpeechSynthesisVoiceQuality, AVSpeechSynthesizer, AVSpeechUtterance,
};
use objc2_foundation::NSString;

use super::{
  Audio, Config, Engine, EngineInfo, Kind, Result, SpeakOptions, Voice, wav,
};

/// no buffer that long: the synthesizer stuck
const BUFFER_TIMEOUT: Duration = Duration::from_secs(30);

/// The synthesizer, kept alive across threads: made, used and released only
/// on the main thread; the worker thread only moves it back there.
/// The field is never read, only held: dropped, it releases the synthesizer.
struct MainSynth(#[allow(dead_code)] objc2::rc::Retained<AVSpeechSynthesizer>);

// SAFETY: the inner synthesizer is only touched (cloned, dropped) on the
// main thread; other threads only move the wrapper, never deref it
unsafe impl Send for MainSynth {}

type Alive = Arc<Mutex<Option<MainSynth>>>;

/// Lets go of the synthesizer, on the main thread.
fn release_synth(alive: &Alive) {
  let synth = alive.lock().ok().and_then(|mut guard| guard.take());
  if let Some(synth) = synth {
    DispatchQueue::main().exec_async(move || drop(synth));
  }
}

fn all_voices() -> Vec<Voice> {
  // SAFETY: class methods and getters of the voices, from any thread
  unsafe {
    let voices = AVSpeechSynthesisVoice::speechVoices();
    (0..voices.count())
      .map(|i| {
        let v = voices.objectAtIndex(i);
        let quality = v.quality();
        let quality = if quality == AVSpeechSynthesisVoiceQuality::Premium {
          " (Premium)"
        } else if quality == AVSpeechSynthesisVoiceQuality::Enhanced {
          " (Enhanced)"
        } else {
          ""
        };
        Voice {
          id: v.identifier().to_string(),
          name: format!("{}{quality}", v.name()),
          lang: v.language().to_string(),
        }
      })
      .collect()
  }
}

enum BufferEvent {
  Samples(f64, Vec<i16>),
  End,
  Unsupported,
}

/// The first channel of a buffer, as 16-bit samples, and its rate.
///
/// # Safety
/// `buffer` is a buffer given to the callback of `writeUtterance`.
unsafe fn samples_of(buffer: &AVAudioBuffer) -> BufferEvent {
  let Some(pcm) = buffer.downcast_ref::<AVAudioPCMBuffer>() else {
    return BufferEvent::End;
  };
  // SAFETY: the buffer is valid during the callback; the channel data has
  // frameLength frames, interleaved or not
  unsafe {
    let frames = pcm.frameLength() as usize;
    if frames == 0 {
      return BufferEvent::End;
    }
    let format = pcm.format();
    let channels = format.channelCount() as usize;
    if channels == 0 {
      return BufferEvent::Unsupported;
    }
    let stride = if format.isInterleaved() { channels } else { 1 };
    let common = format.commonFormat();
    let samples = if common == AVAudioCommonFormat::PCMFormatInt16 {
      let channels_ptr = pcm.int16ChannelData();
      if channels_ptr.is_null() {
        return BufferEvent::Unsupported;
      }
      let data = (*channels_ptr).as_ptr();
      if data.is_null() {
        return BufferEvent::Unsupported;
      }
      (0..frames).map(|i| *data.add(i * stride)).collect()
    } else if common == AVAudioCommonFormat::PCMFormatFloat32 {
      let channels_ptr = pcm.floatChannelData();
      if channels_ptr.is_null() {
        return BufferEvent::Unsupported;
      }
      let data = (*channels_ptr).as_ptr();
      if data.is_null() {
        return BufferEvent::Unsupported;
      }
      (0..frames)
        .map(|i| (*data.add(i * stride) * 32767.0).clamp(-32768.0, 32767.0) as i16)
        .collect()
    } else {
      return BufferEvent::Unsupported;
    };
    BufferEvent::Samples(format.sampleRate(), samples)
  }
}

pub struct AvSpeech;

impl Engine for AvSpeech {
  fn info(&self) -> EngineInfo {
    EngineInfo {
      id: "system",
      name: "System (macOS)",
      kind: Kind::Audio,
      online: false,
      fields: vec![],
    }
  }

  fn available(&self, _: &Config) -> bool {
    !all_voices().is_empty()
  }

  fn voices(&self, _: &Config) -> Result<Vec<Voice>> {
    Ok(all_voices())
  }

  fn synthesize(
    &self,
    text: &str,
    options: &SpeakOptions,
    _: &Config,
  ) -> Result<Audio> {
    let (sender, buffers) = mpsc::channel::<BufferEvent>();
    let text = text.to_string();
    let voice = options.voice.clone();
    let lang = options.lang.clone();
    let alive: Alive = Arc::new(Mutex::new(None));
    let alive_main = Arc::clone(&alive);
    // made on the main thread, its run loop delivering the buffers
    DispatchQueue::main().exec_async(move || {
      // SAFETY: the synthesizer and the utterance made and used here, on the
      // main thread; the block kept by the synthesizer until the end
      unsafe {
        let synth = AVSpeechSynthesizer::new();
        let utterance =
          AVSpeechUtterance::speechUtteranceWithString(&NSString::from_str(&text));
        let chosen = match (&voice, &lang) {
          (Some(id), _) => {
            AVSpeechSynthesisVoice::voiceWithIdentifier(&NSString::from_str(id))
          }
          (None, Some(lang)) => AVSpeechSynthesisVoice::voiceWithLanguage(Some(
            &NSString::from_str(lang),
          )),
          (None, None) => None,
        };
        utterance.setVoice(chosen.as_deref());
        // the synthesizer alive until the last buffer, then let go (it
        // keeps the block, the block kept it)
        if let Ok(mut guard) = alive_main.lock() {
          *guard = Some(MainSynth(synth.clone()));
        }
        let alive_cb = Arc::clone(&alive_main);
        let block = RcBlock::new(move |buffer: NonNull<AVAudioBuffer>| {
          let event = samples_of(buffer.as_ref());
          let end = !matches!(event, BufferEvent::Samples(_, _));
          let _ = sender.send(event);
          if end && let Ok(mut guard) = alive_cb.lock() {
            guard.take();
          }
        });
        synth.writeUtterance_toBufferCallback(&utterance, RcBlock::as_ptr(&block));
      }
    });
    let mut rate = 22050.0;
    let mut samples = Vec::new();
    loop {
      match buffers.recv_timeout(BUFFER_TIMEOUT) {
        Ok(BufferEvent::Samples(r, s)) => {
          rate = r;
          samples.extend(s);
        }
        Ok(BufferEvent::End) => break,
        Ok(BufferEvent::Unsupported) => {
          release_synth(&alive);
          return Err("Unsupported audio buffer format from macOS speech".into());
        }
        Err(_) => {
          release_synth(&alive);
          return Err("The speech of macOS does not answer".into());
        }
      }
    }
    release_synth(&alive);
    if samples.is_empty() {
      return Err("The speech of macOS made no audio".into());
    }
    Ok(Audio {
      bytes: wav(&samples, rate.round() as u32),
      ext: "wav",
    })
  }
}
