import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { writeFile } from "@/host/web/fs";
import { useWebFs } from "@/testUtils";
import { coverPathOf, Covers } from "./covers";

const WS = "/mdSilo";
const book = (hash: string) => ({ hash });
const revoked: string[] = [];
let made = 0;
const { createObjectURL, revokeObjectURL } = URL;

beforeEach(async () => {
  await useWebFs();
  made = 0;
  revoked.length = 0;
  URL.createObjectURL = () => `blob:${++made}`;
  URL.revokeObjectURL = (url) => void revoked.push(url);
});
afterEach(() => {
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

// as write_file_bytes does, with a Blob the fake IndexedDB keeps
const cache = (hash: string) =>
  writeFile(
    coverPathOf(WS, hash),
    new NodeBlob([new Uint8Array([1])]) as unknown as Blob,
  );

/** Shown until its cover is read. */
async function show(covers: Covers, hash: string) {
  const tell = vi.fn();
  const stop = covers.use(book(hash), tell);
  if (!covers.url(book(hash)))
    await vi.waitFor(() => expect(tell).toHaveBeenCalled());
  return stop;
}

test("a cover read as it shows, kept a while, the oldest dropped", async () => {
  const covers = new Covers(WS);
  for (let i = 0; i <= 201; i++) await cache(`h${i}`);
  const stay = await show(covers, "h0");
  expect(covers.url(book("h0"))).toBe("blob:1");
  for (let i = 1; i <= 201; i++) (await show(covers, `h${i}`))();
  // h1 dropped; h0 still shown, the others kept
  expect(revoked).toEqual(["blob:2"]);
  expect(covers.url(book("h1"))).toBeUndefined();
  expect(covers.url(book("h0"))).toBe("blob:1");
  expect(covers.url(book("h201"))).toBe("blob:202");
  stay();
  covers.clear();
  expect(new Set(revoked).size).toBe(202);
});

test("a cover made later, or changed, is read again", async () => {
  const covers = new Covers(WS);
  await show(covers, "a");
  expect(covers.url(book("a"))).toBeUndefined();
  await cache("a");
  covers.refresh(["b"]);
  covers.refresh(["a"]);
  await vi.waitFor(() => expect(covers.url(book("a"))).toBe("blob:1"));
  covers.refresh();
  // the old one until the new one is read
  expect(covers.url(book("a"))).toBe("blob:1");
  await vi.waitFor(() => expect(covers.url(book("a"))).toBe("blob:2"));
  expect(revoked).toEqual(["blob:1"]);
});

test("a cover not shown any more once read is not kept", async () => {
  const covers = new Covers(WS);
  await cache("a");
  covers.use(book("a"), () => {});
  covers.clear();
  await vi.waitFor(() => expect(revoked).toEqual(["blob:1"]));
  expect(covers.url(book("a"))).toBeUndefined();
});
