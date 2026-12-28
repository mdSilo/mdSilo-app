package com.mdsilo.app

import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import androidx.appcompat.app.AppCompatActivity
import androidx.core.os.HandlerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

@InvokeArg
class SynthesizeArgs {
  lateinit var text: String
  lateinit var path: String
  var voice: String? = null
  var lang: String? = null
}

/**
 * The speech engine of the system, called by src/tts/android.rs. Only its
 * voices on the device: those which send the text to a service are left out.
 */
@TauriPlugin
class SpeechPlugin(private val activity: Activity) : Plugin(activity) {
  private val main = Handler(Looper.getMainLooper())
  /** marks the timeouts, to cancel them alone: the requests are posted to `main` too */
  private val timeouts = Any()
  private val sequence = AtomicLong()
  private val making = ConcurrentHashMap<String, (String?) -> Unit>()

  // all on the main thread
  private var speech: TextToSpeech? = null
  private var ready = false
  /** which start: the answer of one given up must not end the next one */
  private var start = 0
  private val waiting = mutableListOf<(TextToSpeech?) -> Unit>()

  /** The engine, started on the first use; none if the device has none. */
  private fun withSpeech(use: (TextToSpeech?) -> Unit) = main.post {
    if (ready) return@post use(speech)
    waiting += use
    if (speech != null) return@post
    val mine = ++start
    speech = TextToSpeech(activity.applicationContext) { status ->
      main.post { started(mine, status == TextToSpeech.SUCCESS) }
    }
    later(START_TIMEOUT) { started(mine, false) }
  }

  private fun later(delay: Long, run: () -> Unit) = HandlerCompat.postDelayed(main, run, timeouts, delay)

  private fun started(which: Int, ok: Boolean) {
    if (which != start || ready || speech == null) return
    ready = ok
    if (ok) speech?.setOnUtteranceProgressListener(listener)
    // tried again the next time: an engine may be installed meanwhile
    else speech = speech?.shutdown().let { null }
    val uses = waiting.toList()
    waiting.clear()
    uses.forEach { it(speech) }
  }

  override fun onDestroy(activity: AppCompatActivity) {
    // on the main thread; started again if used after
    start++
    main.removeCallbacksAndMessages(timeouts)
    speech?.shutdown()
    speech = null
    ready = false
    val uses = waiting.toList()
    waiting.clear()
    uses.forEach { it(null) }
    making.keys.toList().forEach { finish(it, "stopped") }
  }

  private val listener = object : UtteranceProgressListener() {
    override fun onStart(id: String) = Unit
    override fun onDone(id: String) = finish(id, null)
    @Deprecated("Deprecated in Java")
    override fun onError(id: String) = finish(id, "it failed")
    override fun onError(id: String, code: Int) = finish(id, "error $code")
    override fun onStop(id: String, interrupted: Boolean) = finish(id, "stopped")
  }

  private fun finish(id: String, error: String?) {
    making.remove(id)?.invoke(error)
  }

  private fun localVoices(speech: TextToSpeech): List<Voice> = try {
    speech.voices.orEmpty().filter {
      !it.isNetworkConnectionRequired &&
        it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true
    }
  } catch (_: Exception) {
    // some engines throw here
    emptyList()
  }

  @Command
  fun voices(invoke: Invoke) {
    withSpeech { speech ->
      val list = JSArray()
      speech?.let(::localVoices).orEmpty()
        .sortedWith(compareBy({ it.locale.toLanguageTag() }, { it.name }))
        .forEach {
          list.put(JSObject().apply {
            put("id", it.name)
            put("name", "${it.locale.displayName} (${it.name})")
            put("lang", it.locale.toLanguageTag())
          })
        }
      invoke.resolve(JSObject().apply { put("voices", list) })
    }
  }

  /** Writes the speech of the text to the file, a WAV. */
  @Command
  fun synthesize(invoke: Invoke) {
    val args = invoke.parseArgs(SynthesizeArgs::class.java)
    withSpeech { speech ->
      if (speech == null) return@withSpeech invoke.reject("no speech engine on this device")
      val voice = choose(speech, args)
        ?: return@withSpeech invoke.reject("no voice on this device for ${args.lang ?: "this text"}")
      speech.voice = voice
      speech.setSpeechRate(1f)
      val id = "mdsilo-${sequence.incrementAndGet()}"
      making[id] = { error -> if (error == null) invoke.resolve() else invoke.reject(error) }
      if (speech.synthesizeToFile(args.text, Bundle(), File(args.path), id) != TextToSpeech.SUCCESS) {
        finish(id, "the text was refused")
      }
      later(MAKE_TIMEOUT) { finish(id, "no answer") }
    }
  }

  /** The voice chosen, or the one of the language: the engine's own choice if it is on the device. */
  private fun choose(speech: TextToSpeech, args: SynthesizeArgs): Voice? {
    val voices = localVoices(speech)
    args.voice?.let { id -> voices.find { it.name == id }?.let { return it } }
    // some engines throw here too
    val own = runCatching { speech.defaultVoice }.getOrNull()?.let { own -> voices.find { it.name == own.name } }
    val wanted = Locale.forLanguageTag(args.lang ?: return own ?: voices.firstOrNull())
    // 3 letter codes: an engine may say zho or cmn for zh
    val language = iso3(wanted)
    val same = voices.filter { iso3(it.locale) == language || (language == "zho" && iso3(it.locale) == "cmn") }
    if (own != null && own in same && (wanted.country.isEmpty() || own.locale.country == wanted.country)) return own
    return same.sortedByDescending { it.quality }
      .let { list -> list.find { wanted.country.isNotEmpty() && it.locale.country == wanted.country } ?: list.firstOrNull() }
  }

  private fun iso3(locale: Locale) = try {
    locale.isO3Language
  } catch (_: Exception) {
    locale.language
  }

  private companion object {
    const val START_TIMEOUT = 10_000L
    const val MAKE_TIMEOUT = 60_000L
  }
}
