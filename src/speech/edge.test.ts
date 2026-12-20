import { describe, expect, it } from "vitest";
import {
  audioOf,
  EDGE_DEFAULT_VOICE,
  edgeSsml,
  edgeVoiceFor,
  isEdgeBrowser,
} from "./edge";
import { secMsGec } from "./edgeToken";

const message = (header: string, body: number[] = []) => {
  const head = new TextEncoder().encode(header);
  const data = new Uint8Array(2 + head.length + body.length);
  new DataView(data.buffer).setUint16(0, head.length);
  data.set(head, 2);
  data.set(body, 2 + head.length);
  return data.buffer;
};

describe("edge speech", () => {
  it("makes the token of the time, as the Rust side", () => {
    const token = (secs: number) =>
      secMsGec(secs, "6A5AA1D4EAFF4E9FB37E23D68491D6F4");
    // the same in src-tauri/src/tts/edge_token.rs
    expect(token(1_700_000_100)).toBe(
      "0919602B5750900A-EC9DD394F23CB5635CF62A0E8E24136DCD32B26D10C543B10082E482D7516397",
    );
    expect(token(1_700_000_399)).toBe(token(1_700_000_100));
    expect(token(1_700_000_400)).not.toBe(token(1_700_000_100));
  });

  it("knows the browsers the service answers: Edge's only", () => {
    const chrome =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
    expect(isEdgeBrowser(chrome)).toBe(false);
    expect(isEdgeBrowser(`${chrome} Edg/143.0.0.0`)).toBe(true);
    expect(isEdgeBrowser(`${chrome} EdgA/143.0.0.0`)).toBe(true);
    expect(isEdgeBrowser("Mozilla/5.0 (iPhone) EdgiOS/143.0.0.0")).toBe(true);
    expect(
      isEdgeBrowser("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Firefox/140.0"),
    ).toBe(false);
  });

  it("takes the audio of the audio messages only", () => {
    expect([
      ...audioOf(message("X-RequestId:1\r\nPath:audio\r\n", [1, 2, 3]))!,
    ]).toEqual([1, 2, 3]);
    expect(audioOf(message("Path:turn.start\r\n", [1]))).toBeUndefined();
    expect(audioOf(new Uint8Array([0, 9]).buffer)).toBeUndefined();
  });

  it("chooses the voice, else one of the language, else one of all", () => {
    const voices = [
      { id: "en-US-A", name: "A", lang: "en-US" },
      { id: "zh-CN-B", name: "B", lang: "zh-CN" },
    ];
    expect(edgeVoiceFor({ voice: "x", lang: "zh", rate: 1 }, voices)).toBe("x");
    expect(edgeVoiceFor({ lang: "zh-TW", rate: 1 }, voices)).toBe("zh-CN-B");
    expect(edgeVoiceFor({ lang: "fr", rate: 1 }, voices)).toBe(
      EDGE_DEFAULT_VOICE,
    );
  });

  it("escapes the text in the SSML", () => {
    expect(edgeSsml("Tom & <Jerry>", "en-US", "v")).toContain(
      ">Tom &amp; &lt;Jerry&gt;</prosody>",
    );
  });
});
