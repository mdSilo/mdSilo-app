import type { SpeakOptions, Voice } from "./speech";

/**
 * The voices of Microsoft Edge's Read Aloud, free and with no key, for the
 * web build: in the browser, over its WebSocket. The app makes them in Rust,
 * see src-tauri/src/tts/edge.rs.
 */

const HOST = "speech.platform.bing.com";
const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const GEC_VERSION = "1-143.0.3650.75";
/** speaks every language: the voice when none of the language is known */
export const EDGE_DEFAULT_VOICE = "en-US-AvaMultilingualNeural";
const TIMEOUT = 30000;

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

/** The token the service asks, of the time rounded down to 5 minutes, in 100 ns since 1601. */
export async function secMsGec(unixSecs: number): Promise<string> {
  let ticks = Math.floor(unixSecs) + 11644473600;
  ticks -= ticks % 300;
  const text = `${BigInt(ticks) * BigInt(10000000)}${TRUSTED_CLIENT_TOKEN}`;
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return hex(hash).toUpperCase();
}

const query = async () =>
  `TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${await secMsGec(Date.now() / 1000)}&Sec-MS-GEC-Version=${GEC_VERSION}`;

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
      `https://${HOST}/consumer/speech/synthesize/readaloud/voices/list?${await query()}`,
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
  const url = `wss://${HOST}/consumer/speech/synthesize/readaloud/edge/v1?${await query()}&ConnectionId=${uuid()}`;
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
    // the browser tells no more: e.g. refused, or offline
    socket.onerror = () =>
      finish(new Error("Edge speech cannot be reached from this browser"));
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
