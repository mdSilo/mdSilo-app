import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { closeDB } from "./idb";
import { ttsAudio, ttsConfigure, ttsEngines, ttsVoices } from "./tts";

beforeEach(async () => {
  await closeDB();
  globalThis.indexedDB = new IDBFactory();
  vi.restoreAllMocks();
});

const engine = async (id: string) =>
  (await ttsEngines()).find((e) => e.id === id)!;

test("lists the online engines, Edge ready with no setting in Edge", async () => {
  // its speech answers only the Edge browser
  expect((await engine("edge")).available).toBe(false);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Windows NT 10.0) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
  );
  const engines = await ttsEngines();
  expect(engines.map((e) => [e.id, e.available])).toEqual([
    ["edge", true],
    ["azure", false],
    ["openai", false],
  ]);
  expect((await engine("azure")).fields.map((f) => f.name)).toEqual([
    "key",
    "region",
  ]);
});

test("keeps the settings, never showing the key", async () => {
  await ttsConfigure("azure", { key: "k-1", region: " eastus " });
  const azure = await engine("azure");
  expect(azure.available).toBe(true);
  expect(azure.config).toEqual({ key: "", region: "eastus" });
  expect(JSON.stringify(await ttsEngines())).not.toContain("k-1");

  // an empty value forgets the setting
  await ttsConfigure("azure", { key: "" });
  expect((await engine("azure")).config).toEqual({ region: "eastus" });
  await expect(ttsConfigure("nope", {})).rejects.toThrow("No speech engine");
});

test("forgets the key when the URL moves to another host", async () => {
  await ttsConfigure("openai", { key: "sk-1" });
  await ttsConfigure("openai", { url: "https://api.openai.com/v1/" });
  expect((await engine("openai")).config).toEqual({
    key: "",
    url: "https://api.openai.com/v1/",
  });
  await ttsConfigure("openai", { url: "http://localhost:8880/v1" });
  expect((await engine("openai")).config).toEqual({
    url: "http://localhost:8880/v1",
  });
  // a server of one's own needs no key
  expect((await engine("openai")).available).toBe(true);
});

test("makes the audio of OpenAI alike by the browser", async () => {
  URL.createObjectURL = vi.fn(() => "blob:audio");
  URL.revokeObjectURL = vi.fn();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(new Blob(["mp3"]), { status: 200 }));
  await ttsConfigure("openai", { key: "sk-1", voices: "a, b" });
  expect((await ttsVoices("openai")).map((v) => v.id)).toEqual(["a", "b"]);
  expect(await ttsAudio("openai", "Hi", { rate: 1 })).toBe("blob:audio");
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/audio/speech");
  expect((init?.headers as Record<string, string>).Authorization).toBe(
    "Bearer sk-1",
  );
  expect(JSON.parse(init?.body as string)).toMatchObject({
    input: "Hi",
    voice: "a",
  });
});

test("tells the error of the service", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async () => new Response("bad key", { status: 401 }),
  );
  await ttsConfigure("azure", { key: "k", region: "eastus" });
  await expect(ttsAudio("azure", "Hi", { rate: 1 })).rejects.toThrow(
    "401: bad key",
  );
  await ttsConfigure("azure", { region: "east us" });
  await expect(ttsAudio("azure", "Hi", { rate: 1 })).rejects.toThrow(
    "Invalid Azure Speech region",
  );
});
