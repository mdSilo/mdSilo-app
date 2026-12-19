import { describe, expect, it } from "vitest";
import { RELAY_LIMIT, type Preview } from "./api";
import {
  annotationsTargetOf,
  asksRelay,
  relayOkOf,
  splitReceived,
  totalOf,
} from "./receive";

const preview = (sizes: number[]): Preview => ({
  id: "1",
  peer: "abc",
  path: "relay",
  manifest: {
    version: 1,
    from: {},
    createdAt: "",
    items: sizes.map((size, i) => ({ kind: "book", name: `${i}.epub`, size })),
  },
});

describe("relay policy", () => {
  it("adds up the share", () => {
    expect(totalOf(preview([1, 2, 3]))).toBe(6);
  });

  it("asks only on a relay, for a big share", () => {
    expect(asksRelay("relay", RELAY_LIMIT + 1)).toBe(true);
    expect(asksRelay("relay", RELAY_LIMIT)).toBe(false);
    expect(asksRelay("direct", RELAY_LIMIT * 10)).toBe(false);
    expect(asksRelay("lan", RELAY_LIMIT * 10)).toBe(false);
    expect(relayOkOf(10)).toBe(true);
    expect(relayOkOf(RELAY_LIMIT + 1)).toBe(false);
  });
});

describe("annotationsTargetOf", () => {
  const existing = (paths: string[]) => async (p: string) => paths.includes(p);

  it("is the book's annotations file if it has none", async () => {
    expect(await annotationsTargetOf("/r/a.epub", "Bo", existing([]))).toBe(
      "/r/a.epub.md",
    );
  });

  it("is beside it, by the sender, if there are some", async () => {
    expect(
      await annotationsTargetOf("/r/a.epub", "Bo", existing(["/r/a.epub.md"])),
    ).toBe("/r/a.epub.from-Bo.md");
    expect(
      await annotationsTargetOf(
        "/r/a.epub",
        "Bo",
        existing(["/r/a.epub.md", "/r/a.epub.from-Bo.md"]),
      ),
    ).toBe("/r/a.epub.from-Bo-1.md");
  });

  it("makes the sender's name safe", async () => {
    expect(
      await annotationsTargetOf(
        "/r/a.epub",
        "../x/y",
        existing(["/r/a.epub.md"]),
      ),
    ).toBe("/r/a.epub.from-_x_y.md");
  });
});

describe("splitReceived", () => {
  it("keeps annotations of a book only", () => {
    const got = splitReceived([
      { kind: "book", name: "a.epub", path: "/i/a.epub", size: 1 },
      {
        kind: "annotations",
        name: "a.epub.md",
        path: "/i/a.epub.md",
        size: 1,
        forName: "a.epub",
      },
      { kind: "annotations", name: "x.md", path: "/i/x.md", size: 1 },
    ]);
    expect(got.books.map((b) => b.name)).toEqual(["a.epub"]);
    expect(got.annotations.map((a) => a.name)).toEqual(["a.epub.md"]);
  });
});
