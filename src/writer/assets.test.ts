import { describe, expect, test } from "vitest";
import { imageNameOf } from "./assets";

const now = new Date(2026, 11, 2, 9, 5, 7);
const name = (n: string, type = "image/png") =>
  imageNameOf(new File([], n, { type }), now);

describe("the name of an image pasted or dropped", () => {
  test("its own, safe in a path and in a link", () => {
    expect(name("cat.png")).toBe("cat.png");
    expect(name("../a#b?c:d%.png")).toBe("-a-b-c-d-.png");
  });
  test("the time, for one of the clipboard", () => {
    expect(name("image.png")).toBe("image-20261202-090507.png");
    expect(name("", "image/jpeg")).toBe("image-20261202-090507.jpg");
    expect(name("", "image/svg+xml")).toBe("image-20261202-090507.svg");
  });
});
