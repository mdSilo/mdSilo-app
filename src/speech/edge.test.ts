import { describe, expect, it } from "vitest";
import {
  audioOf,
  EDGE_DEFAULT_VOICE,
  edgeSsml,
  edgeVoiceFor,
  secMsGec,
} from "./edge";

const message = (header: string, body: number[] = []) => {
  const head = new TextEncoder().encode(header);
  const data = new Uint8Array(2 + head.length + body.length);
  new DataView(data.buffer).setUint16(0, head.length);
  data.set(head, 2);
  data.set(body, 2 + head.length);
  return data.buffer;
};

describe("edge speech", () => {
  it("makes the token of the time, as the Rust side", async () => {
    expect(await secMsGec(1_700_000_100)).toBe(
      "AE4CF72E466874182A75878E20EADA83D29A1C12CAD9C3E0E014CCE0BFA55880",
    );
    expect(await secMsGec(1_700_000_399)).toBe(await secMsGec(1_700_000_100));
    expect(await secMsGec(1_700_000_400)).not.toBe(
      await secMsGec(1_700_000_100),
    );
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
