/**
 * Web stand-in of src-tauri/src/tts: the online speech engines, made by the
 * browser itself. Microsoft Edge's free voices (src/speech/edge.ts), Azure
 * Speech and the APIs alike OpenAI's `audio/speech`, with the user's key.
 * Their settings are kept in IndexedDB, with the keys, as the AI providers
 * (./ai.ts): there is no other place to keep them on web.
 *
 * `tts_audio` gives an object URL, not a file, played as it is.
 */
import type { Engine, EngineField, SpeakOptions, Voice } from "@/speech/speech";
import {
  edgeAudioUrl,
  edgeSsml,
  edgeVoiceFor,
  edgeVoices,
  isEdgeBrowser,
  keepAudioUrl,
} from "@/speech/edge";
import { KV, get, put } from "./idb";

type Config = Record<string, string>;

const CONFIG_KEY = "tts_config";

const OPENAI_URL = "https://api.openai.com/v1";
const OPENAI_MODEL = "gpt-4o-mini-tts";
const OPENAI_VOICES =
  "alloy, ash, ballad, coral, echo, fable, nova, onyx, sage, shimmer, verse";

const setting = (config: Config, name: string) =>
  config[name]?.trim() || undefined;

type WebEngine = Omit<Engine, "available" | "config"> & {
  available: (config: Config) => boolean;
  voices: (config: Config) => Promise<Voice[]>;
  audio: (
    text: string,
    options: SpeakOptions,
    config: Config,
  ) => Promise<string>;
};

/** The body of the response, or its status and text as the error. */
async function checked(resp: Response): Promise<Blob> {
  if (!resp.ok) {
    const text = (await resp.text().catch(() => "")).slice(0, 300);
    throw new Error(`${resp.status}: ${text}`);
  }
  return resp.blob();
}

/** fetch, a failure told as the browser's refusal (CORS) or offline */
async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(
      `${new URL(url).host} cannot be reached from this browser (offline, or it does not allow browsers)`,
    );
  }
}

// Azure Speech

const validRegion = (region: string) => /^[A-Za-z0-9-]{1,32}$/.test(region);

function azureEndpoint(config: Config, path: string) {
  const key = setting(config, "key");
  if (!key) throw new Error("No key of Azure Speech");
  const region = setting(config, "region");
  if (!region) throw new Error("No region of Azure Speech");
  if (!validRegion(region))
    throw new Error(`Invalid Azure Speech region: ${region}`);
  return {
    url: `https://${region}.tts.speech.microsoft.com/cognitiveservices/${path}`,
    key,
  };
}

/** the voices, by region, asked once */
const azureVoicesOf = new Map<string, Promise<Voice[]>>();

function azureVoices(config: Config): Promise<Voice[]> {
  const { url, key } = azureEndpoint(config, "voices/list");
  let voices = azureVoicesOf.get(url);
  if (!voices) {
    voices = (async () => {
      const resp = await request(url, {
        headers: { "Ocp-Apim-Subscription-Key": key },
      });
      const list = JSON.parse(await (await checked(resp)).text()) as {
        ShortName: string;
        DisplayName: string;
        Locale: string;
      }[];
      return list.map((v) => ({
        id: v.ShortName,
        name: `${v.DisplayName} (${v.ShortName})`,
        lang: v.Locale,
      }));
    })();
    voices.catch(() => azureVoicesOf.delete(url));
    azureVoicesOf.set(url, voices);
  }
  return voices;
}

// OpenAI and alike

/** The voices given in the settings, else OpenAI's: of no language, they speak them all. */
const openaiVoices = (config: Config): Voice[] =>
  (setting(config, "voices") ?? OPENAI_VOICES)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => ({ id: v, name: v, lang: "" }));

const field = (
  name: string,
  label: string,
  secret = false,
  placeholder = "",
): EngineField => ({ name, label, secret, placeholder });

const ENGINES: WebEngine[] = [
  {
    id: "edge",
    name: "Microsoft Edge (free)",
    kind: "audio",
    online: true,
    fields: [],
    // its speech answers only the Edge browser
    available: () => isEdgeBrowser(),
    voices: () => edgeVoices(),
    audio: (text, options) => edgeAudioUrl(text, options),
  },
  {
    id: "azure",
    name: "Azure Speech",
    kind: "audio",
    online: true,
    fields: [
      field("key", "Key", true),
      field("region", "Region", false, "eastus"),
    ],
    available: (config) =>
      Boolean(setting(config, "key") && setting(config, "region")),
    voices: azureVoices,
    audio: async (text, options, config) => {
      const voices = await azureVoices(config).catch(() => []);
      // the voice chosen, of the language, else one speaking all, as Edge's
      const voice = edgeVoiceFor(options, voices);
      const { url, key } = azureEndpoint(config, "v1");
      const resp = await request(url, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": key,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        },
        body: edgeSsml(text, options.lang ?? "en-US", voice),
      });
      return keepAudioUrl(await checked(resp));
    },
  },
  {
    id: "openai",
    name: "OpenAI or alike",
    kind: "audio",
    online: true,
    fields: [
      field("key", "Key", true),
      field("url", "API URL", false, OPENAI_URL),
      field("model", "Model", false, OPENAI_MODEL),
      field("voices", "Voices", false, OPENAI_VOICES),
    ],
    // a key, or the URL of a server of one's own, which may need none
    available: (config) =>
      Boolean(setting(config, "key") || setting(config, "url")),
    voices: async (config) => openaiVoices(config),
    audio: async (text, options, config) => {
      const url = (setting(config, "url") ?? OPENAI_URL).replace(/\/+$/, "");
      const voice = options.voice ?? openaiVoices(config)[0]?.id;
      if (!voice) throw new Error("No voice");
      const key = setting(config, "key");
      const resp = await request(`${url}/audio/speech`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify({
          model: setting(config, "model") ?? OPENAI_MODEL,
          input: text,
          voice,
          response_format: "mp3",
        }),
      });
      return keepAudioUrl(await checked(resp));
    },
  },
];

function engineOf(id: string): WebEngine {
  const engine = ENGINES.find((e) => e.id === id);
  if (!engine) throw new Error(`No speech engine ${id}`);
  return engine;
}

const configs = async () =>
  (await get<Record<string, Config>>(KV, CONFIG_KEY)) ?? {};

const configOf = async (id: string) => (await configs())[id] ?? {};

/** The settings to show: the secret ones only as set or not. */
function shownConfig(engine: WebEngine, config: Config): Config {
  return Object.fromEntries(
    engine.fields
      .filter((f) => config[f.name] !== undefined)
      .map((f) => [f.name, f.secret ? "" : config[f.name]]),
  );
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

export async function ttsEngines(): Promise<Engine[]> {
  const all = await configs();
  return ENGINES.map(({ available, voices: _v, audio: _a, ...info }) => {
    const config = all[info.id] ?? {};
    return {
      ...info,
      available: available(config),
      config: shownConfig(engineOf(info.id), config),
    };
  });
}

export async function ttsVoices(engine: string): Promise<Voice[]> {
  return engineOf(engine).voices(await configOf(engine));
}

export async function ttsAudio(
  engine: string,
  text: string,
  options: SpeakOptions,
): Promise<string> {
  return engineOf(engine).audio(text, options, await configOf(engine));
}

/** Set the given settings of an engine; an empty value forgets the setting. */
export async function ttsConfigure(engine: string, changes: Config) {
  engineOf(engine);
  const all = await configs();
  const config = { ...(all[engine] ?? {}) };
  // the key is never sent to another host than the one it was given for
  if (changes.url !== undefined && changes.key === undefined) {
    const prev = originOf(config.url || OPENAI_URL);
    const next = originOf(changes.url.trim() || OPENAI_URL);
    if (!prev || prev !== next) delete config.key;
  }
  for (const [name, value] of Object.entries(changes)) {
    const v = value.trim();
    if (v) config[name] = v;
    else delete config[name];
  }
  if (Object.keys(config).length > 0) all[engine] = config;
  else delete all[engine];
  await put(KV, all, CONFIG_KEY);
}
