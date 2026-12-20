import { describe, expect, it } from "vitest";
import { formatSize, shortId, ticketIn } from "./api";

describe("ticketIn", () => {
  const code = `mdsilo:blob${"a".repeat(40)}`;

  it("finds the code in what is pasted", () => {
    expect(ticketIn(code)).toBe(code);
    expect(ticketIn(`  ${code}\n`)).toBe(code);
    expect(ticketIn(`Here: ${code} enjoy`)).toBe(code);
    // broken over lines by a chat app
    expect(ticketIn(`${code.slice(0, 20)}\n${code.slice(20)}`)).toBe(code);
  });

  it("takes iroh's codes without the prefix", () => {
    const bare = `blob${"b".repeat(40)}`;
    expect(ticketIn(bare)).toBe(bare);
  });

  it("finds nothing in other text", () => {
    expect(ticketIn("")).toBeUndefined();
    expect(ticketIn("hello world")).toBeUndefined();
    expect(ticketIn("mdsilo:blob")).toBeUndefined();
  });
});

describe("formatSize", () => {
  it("tells sizes", () => {
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(1536)).toBe("1.5 KB");
    expect(formatSize(300 * 1024 * 1024)).toBe("300 MB");
  });
});

describe("shortId", () => {
  it("keeps the start", () => {
    expect(shortId("abcdef0123456789")).toBe("abcdef01");
  });
});
