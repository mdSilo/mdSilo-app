import { GEC_TOKEN_VERSION, secMsGec } from "./edgeToken";
import type { SpeakOptions, Voice } from "./speech";

/**
 * The voices of Microsoft Edge's Read Aloud, free and with no key, for the
 * web build: in the browser, over its WebSocket. The app makes them in Rust,
 * see src-tauri/src/tts/edge.rs.
 */

// What the service checks, as `edge-tts` sends it (src/edge_tts/constants.py
// and drm.py), the same as src-tauri/src/tts/edge.rs: when the service
// refuses, one of these, or the token, has changed there.
const HOST = "speech.platform.bing.com";
const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
/** speaks every language: the voice when none of the language is known */
export const EDGE_DEFAULT_VOICE = "en-US-AvaMultilingualNeural";
const TIMEOUT = 30000;

/**
 * The service opens its WebSocket only to a User-Agent of a recent Edge
 * (`Edg/`, `EdgA/`, `EdgiOS/`), whatever the origin; a page cannot set the
 * User-Agent of a WebSocket, so of the browsers only Edge is answered. The
 * voices list, a fetch, is answered to all.
 */
export const isEdgeBrowser = (userAgent = globalThis.navigator?.userAgent) =>
  /\bEdg(A|iOS)?\//.test(userAgent ?? "");

export const EDGE_BROWSER_ONLY =
  "Microsoft Edge's free voices answer only the Edge browser: use them in the app or in Edge, or choose another engine";

const query = () =>
  `TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${secMsGec(Date.now() / 1000, TRUSTED_CLIENT_TOKEN)}&Sec-MS-GEC-Version=${GEC_TOKEN_VERSION}-${CHROMIUM_FULL_VERSION}`;

const uuid = () => crypto.randomUUID().replaceAll("-", "");

const escapeXml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c] ?? c,
  );

export const edgeSsml = (text: string, lang: string, voice: string) =>
  `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${escapeXml(lang)}'><voice name='${escapeXml(voice)}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;

/** The audio of a binary message, if it is audio: a header of the length given by its 2 first bytes. */
export function audioOf(data: ArrayBuffer): Uint8Array | undefined {
  if (data.byteLength < 2) return undefined;
  const len = new DataView(data).getUint16(0);
  if (data.byteLength < 2 + len) return undefined;
  const header = new TextDecoder().decode(new Uint8Array(data, 2, len));
  return header.split("\r\n").includes("Path:audio")
    ? new Uint8Array(data, 2 + len)
    : undefined;
}

const isTurnEnd = (text: string) =>
  text.split("\r\n").includes("Path:turn.end");

let voicesOnce: Promise<Voice[]> | undefined;

/** The voices of the service, asked once. */
export function edgeVoices(): Promise<Voice[]> {
  voicesOnce ??= (async () => {
    const resp = await fetch(
      `https://${HOST}/consumer/speech/synthesize/readaloud/voices/list?${query()}`,
    );
    if (!resp.ok) throw new Error(`Edge speech voices: ${resp.status}`);
    const list = (await resp.json()) as {
      ShortName: string;
      Locale: string;
      Gender?: string;
    }[];
    return list.map((v) => ({
      id: v.ShortName,
      name: v.Gender ? `${v.ShortName} (${v.Gender})` : v.ShortName,
      lang: v.Locale,
    }));
  })();
  voicesOnce.catch(() => (voicesOnce = undefined));
  return voicesOnce;
}

/** The voice chosen, else the first of the language, else one of all. */
export function edgeVoiceFor(options: SpeakOptions, voices: Voice[]): string {
  if (options.voice) return options.voice;
  const lang = options.lang?.toLowerCase();
  if (lang) {
    const of = (prefix: string) =>
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix))?.id;
    const found = of(lang) ?? of(lang.split("-")[0]);
    if (found) return found;
  }
  return EDGE_DEFAULT_VOICE;
}

/** The audio of the SSML, in MP3. */
async function synthesize(ssml: string): Promise<Blob> {
  if (!isEdgeBrowser()) throw new Error(EDGE_BROWSER_ONLY);
  const url = `wss://${HOST}/consumer/speech/synthesize/readaloud/edge/v1?${query()}&ConnectionId=${uuid()}`;
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    const parts: Uint8Array[] = [];
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else if (parts.length === 0)
        reject(new Error("Edge speech made no audio"));
      else resolve(new Blob(parts as BlobPart[], { type: "audio/mpeg" }));
    };
    const timer = setTimeout(
      () => finish(new Error("Edge speech does not answer")),
      TIMEOUT,
    );
    socket.onopen = () => {
      const time = new Date().toString();
      socket.send(
        `X-Timestamp:${time}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`,
      );
      socket.send(
        `X-RequestId:${uuid()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${time}Z\r\nPath:ssml\r\n\r\n${ssml}`,
      );
    };
    socket.onmessage = (e: MessageEvent) => {
      if (typeof e.data === "string") {
        if (isTurnEnd(e.data)) finish();
      } else if (e.data instanceof ArrayBuffer) {
        const audio = audioOf(e.data);
        if (audio) parts.push(audio);
      }
    };
    // the browser tells no more: refused (a 403: an Edge too old, or the
    // service changed what it asks), or offline
    socket.onerror = () =>
      finish(
        new Error(
          "Edge speech cannot be reached: offline, or refused (update Edge, or the service has changed)",
        ),
      );
    socket.onclose = () => finish();
  });
}

/** the audio made, at most, the older revoked */
const KEPT = 16;
const urls: string[] = [];

/** An object URL of the audio, the older ones revoked. */
export function keepAudioUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  while (urls.length > KEPT) URL.revokeObjectURL(urls.shift()!);
  return url;
}

/** The URL of the audio of the text, an object URL. */
export async function edgeAudioUrl(
  text: string,
  options: SpeakOptions,
): Promise<string> {
  const voices = await edgeVoices().catch(() => []);
  const voice = edgeVoiceFor(options, voices);
  const blob = await synthesize(edgeSsml(text, options.lang ?? "en-US", voice));
  return keepAudioUrl(blob);
}
