import "fake-indexeddb/auto";
import { vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { closeDB, KV, get, isQuotaError, put } from "./idb";
import { isDir, resetFsInit } from "./fs";
import { invoke, convertFileSrc } from "./core";
import { getCurrentWindow } from "./window";
import { normalize, join, parent, basename, isWithin } from "./path";
import {
  parseFeed,
  proxiedUrl,
  getCorsProxy,
  resetBuiltinProxy,
  PUBLIC_CORS_PROXY,
} from "./feed";
import {
  buildBackup,
  backupFileName,
  lastBackup,
  restoreBackup,
  writeToFolder,
  LAST_BACKUP_KEY,
} from "./backup";
import { crc32, crc32Blob, createZipOfBlobs } from "./zip";
import * as fs from "./fs";
import {
  BACKUP_SNOOZE_KEY,
  backupReminderDue,
  clearAllData,
  formatBytes,
  reportQuotaError,
} from "./siteData";
import { ask, message, open } from "./dialog";

beforeEach(async () => {
  await closeDB();
  resetFsInit();
  resetBuiltinProxy();
  globalThis.indexedDB = new IDBFactory();
});

const flush = () => new Promise((r) => setTimeout(r, 10));

describe("path", () => {
  it("normalizes and joins", () => {
    expect(normalize("a\\b//c/")).toBe("/a/b/c");
    expect(normalize("/a/./b/../c")).toBe("/a/c");
    expect(normalize("")).toBe("/");
    expect(join("/a/", "/b/", "c.md")).toBe("/a/b/c.md");
    expect(parent("/a/b")).toBe("/a");
    expect(parent("/a")).toBe("/");
    expect(parent("/")).toBe("/");
    expect(basename("/a/b.md")).toBe("b.md");
    expect(isWithin("/a/b", "/a")).toBe(true);
    expect(isWithin("/ab", "/a")).toBe(false);
  });
});

describe("web invoke: files", () => {
  it("seeds the default workspace", async () => {
    expect(await invoke("is_dir", { path: "/mdSilo" })).toBe(true);
    expect(
      await invoke("read_file", { filePath: "/mdSilo/writing/Welcome.md" }),
    ).toContain("web version");
    expect(await invoke("create_mdsilo_dir")).toBe("/mdSilo");
  });

  it("writes, reads and lists files", async () => {
    expect(
      await invoke("write_file", { filePath: "/w/sub/a.md", text: "# A" }),
    ).toBe(true);
    expect(await invoke("is_dir", { path: "/w/sub" })).toBe(true);
    expect(await invoke("is_file", { path: "/w/sub/a.md" })).toBe(true);
    expect(await invoke("file_exist", { filePath: "/w/none.md" })).toBe(false);
    expect(await invoke("read_file", { filePath: "/w/sub/a.md" })).toBe("# A");
    expect(await invoke("read_file", { filePath: "/w/none.md" })).toBe("");

    await invoke("create_file", { filePath: "/w/.hidden.md" });
    const list = await invoke<{ file_name: string; is_dir: boolean }[]>(
      "list_directory",
      { dir: "/w" },
    );
    expect(list.map((f) => [f.file_name, f.is_dir])).toEqual([["sub", true]]);
    const all = await invoke<{
      files: { file_name: string; is_hidden: boolean }[];
    }>("read_directory", { dir: "/w" });
    expect(all.files.find((f) => f.file_name === ".hidden.md")?.is_hidden).toBe(
      true,
    );

    const meta = await invoke<Record<string, unknown>>("get_file_meta", {
      filePath: "/w/sub/a.md",
    });
    expect(meta).toMatchObject({
      file_path: "/w/sub/a.md",
      file_name: "a.md",
      file_text: "# A",
      is_file: true,
      is_dir: false,
    });
    expect(
      (meta.last_modified as { secs_since_epoch: number }).secs_since_epoch,
    ).toBeGreaterThan(0);
    await expect(
      invoke("get_file_meta", { filePath: "/w/none.md" }),
    ).rejects.toThrow();
  });

  it("handles path commands like the rust end", async () => {
    await invoke("write_file", { filePath: "/w/a.md", text: "" });
    expect(
      await invoke("join_paths", { root: "/w/", parts: ["/x/", "y.md"] }),
    ).toBe("/w/x/y.md");
    expect(await invoke("get_parent_dir", { path: "/w/a.md" })).toBe("/w");
    expect(await invoke("get_dirpath", { path: "/w/a.md" })).toBe("/w");
    expect(await invoke("get_dirpath", { path: "/w/" })).toBe("/w");
    expect(await invoke("get_dirpath", { path: "/none" })).toBe("");
    expect(await invoke("get_basename", { filePath: "/w/a.md" })).toEqual([
      "a.md",
      true,
    ]);
    expect(await invoke("get_basename", { filePath: "/w" })).toEqual([
      "w",
      false,
    ]);
  });

  it("renames, copies and deletes", async () => {
    await invoke("write_file", { filePath: "/w/d/a.md", text: "a" });
    await invoke("write_file", { filePath: "/w/d/e/b.md", text: "b" });
    expect(
      await invoke("rename_file", { fromPath: "/w/d", toPath: "/w/n" }),
    ).toBe(true);
    expect(await invoke("file_exist", { filePath: "/w/d/a.md" })).toBe(false);
    expect(await invoke("read_file", { filePath: "/w/n/e/b.md" })).toBe("b");
    expect(
      await invoke("rename_file", { fromPath: "/w/n", toPath: "/w/n/x" }),
    ).toBe(false);

    expect(
      await invoke("copy_file", { srcPath: "/w/n/a.md", toPath: "/w/c/a.md" }),
    ).toBe(true);
    expect(await invoke("read_file", { filePath: "/w/c/a.md" })).toBe("a");
    expect(
      await invoke("copy_file_to_assets", {
        srcPath: "/w/c/a.md",
        workDir: "/w",
      }),
    ).toEqual(["/w/assets/a.md", "./assets/a.md"]);

    expect(await invoke("delete_files", { paths: ["/w/n"] })).toBe(true);
    expect(await invoke("file_exist", { filePath: "/w/n/e/b.md" })).toBe(false);
    expect(await invoke("file_exist", { filePath: "/w/c/a.md" })).toBe(true);
  });

  it("copies assets without replacing another file", async () => {
    await invoke("write_file", { filePath: "/w/x/pic.png", text: "first" });
    await invoke("write_file", { filePath: "/w/y/pic.png", text: "second" });
    expect(
      await invoke("copy_file_to_assets", {
        srcPath: "/w/x/pic.png",
        workDir: "/w",
      }),
    ).toEqual(["/w/assets/pic.png", "./assets/pic.png"]);
    // another file of the same name
    expect(
      await invoke("copy_file_to_assets", {
        srcPath: "/w/y/pic.png",
        workDir: "/w",
      }),
    ).toEqual(["/w/assets/pic-1.png", "./assets/pic-1.png"]);
    expect(await invoke("read_file", { filePath: "/w/assets/pic.png" })).toBe(
      "first",
    );
    expect(await invoke("read_file", { filePath: "/w/assets/pic-1.png" })).toBe(
      "second",
    );
    // the same file again, or the asset itself: no new copy
    expect(
      await invoke("copy_file_to_assets", {
        srcPath: "/w/y/pic.png",
        workDir: "/w",
      }),
    ).toEqual(["/w/assets/pic-1.png", "./assets/pic-1.png"]);
    expect(
      await invoke("copy_file_to_assets", {
        srcPath: "/w/assets/pic.png",
        workDir: "/w",
      }),
    ).toEqual(["/w/assets/pic.png", "./assets/pic.png"]);
    expect(await invoke("read_file", { filePath: "/w/assets/pic.png" })).toBe(
      "first",
    );
  });

  it("emits changes on watched dir", async () => {
    const events: unknown[] = [];
    const unlisten = await getCurrentWindow().listen("changes", (e) =>
      events.push(e.payload),
    );
    await invoke("listen_dir", { dir: "/w" });
    await invoke("write_file", { filePath: "/w/a.md", text: "1" });
    await invoke("write_file", { filePath: "/w/a.md", text: "2" });
    await invoke("write_file", { filePath: "/other/b.md", text: "" });
    await flush();
    expect(events).toEqual([
      { paths: ["/w"], event: "create" },
      { paths: ["/w/a.md"], event: "create" },
      { paths: ["/w/a.md"], event: "write" },
    ]);
    await getCurrentWindow().emit("unlisten_dir");
    await invoke("write_file", { filePath: "/w/c.md", text: "" });
    await flush();
    expect(events).toHaveLength(3);
    unlisten();
  });

  it("indexes the notes of a dir, without writing into it", async () => {
    await invoke("write_file", { filePath: "/w/a.md", text: "# A [[b]]" });
    await invoke("write_file", { filePath: "/w/sub/b.md", text: "# B" });
    await invoke("write_file", { filePath: "/w/.git/c.md", text: "" });
    const notes = await invoke<{ id: string; title: string }[]>("index_open", {
      dir: "/w",
    });
    expect(notes.map((n) => n.id).sort()).toEqual([
      "/w/a.md",
      "/w/sub",
      "/w/sub/b.md",
    ]);
    expect(notes.find((n) => n.id === "/w/a.md")).toMatchObject({
      title: "a",
      links: ["b"],
      is_dir: false,
    });
    expect(await invoke("file_exist", { filePath: "/w/mdsilo.json" })).toBe(
      false,
    );
    expect(await invoke("index_open", { dir: "/none" })).toEqual([]);
  });

  it("converts file path to url", () => {
    expect(convertFileSrc("/w/a b.png")).toBe("/__mdsilo_fs__/w/a%20b.png");
  });

  it("rejects unknown command", async () => {
    await expect(invoke("no_such_cmd")).rejects.toThrow("not supported");
  });
});

describe("web invoke: storage", () => {
  it("sets, gets and deletes data", async () => {
    expect(await invoke("get_data", { key: "k" })).toEqual({
      status: false,
      data: null,
    });
    await invoke("set_data", { key: "k", value: { a: 1 } });
    expect(await invoke("get_data", { key: "k" })).toEqual({
      status: true,
      data: { a: 1 },
    });
    await invoke("delete_data", { key: "k" });
    expect(await invoke("get_data", { key: "k" })).toEqual({
      status: false,
      data: null,
    });
  });

  it("keeps logs newest first", async () => {
    await invoke("set_log", {
      logData: [{ ty: "Error", info: "1", timestamp: "t1" }],
    });
    await invoke("set_log", {
      logData: [{ ty: "Error", info: "2", timestamp: "t2" }],
    });
    expect(
      (await invoke<{ info: string }[]>("get_log")).map((l) => l.info),
    ).toEqual(["2", "1"]);
    await invoke("del_log");
    expect(await invoke("get_log")).toEqual([]);
  });
});

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title><description>d</description>
<item><title>P1</title><link>https://b.com/1</link><description>s1</description>
<enclosure url="https://b.com/1.mp3" type="audio/mpeg" length="1"/></item>
<item><title>P2</title><link>https://b.com/2</link><description>s2</description></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom</title>
<updated>2024-01-01T00:00:00Z</updated><entry><title>E1</title><link href="https://a.com/1"/>
<updated>2024-01-01T00:00:00Z</updated><summary>sum</summary></entry></feed>`;

describe("web invoke: feed", () => {
  test("parseFeed: a JSON Feed", () => {
    const json = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "J",
      description: "about",
      items: [
        {
          id: "1",
          url: "https://j.org/1",
          title: "One",
          content_html: "<p>hi</p>",
          summary: "s",
          date_published: "2026-01-02T10:00:00+02:00",
          authors: [{ name: "Ann" }, { name: "Bo" }],
          attachments: [
            { url: "https://j.org/1.mp3", mime_type: "audio/mpeg" },
          ],
        },
        {
          id: "https://j.org/2",
          content_text: "a < b\nc\n\nd",
          date_modified: "2026-01-03T00:00:00Z",
          author: { name: "Cy" },
        },
        { id: 3, external_url: "https://e.org/3", summary: "only" },
      ],
    });
    const res = parseFeed(`\ufeff ${json}`, "https://j.org/feed.json", "rss")!;
    expect(res.channel).toEqual({
      title: "J",
      link: "https://j.org/feed.json",
      description: "about",
      published: "Sat, 03 Jan 2026 00:00:00 GMT",
      ty: "rss",
    });
    expect(res.articles[0]).toMatchObject({
      url: "https://j.org/1",
      content: "<p>hi</p>",
      author: "Ann, Bo",
      audio_url: "https://j.org/1.mp3",
      published: "Fri, 02 Jan 2026 08:00:00 GMT",
    });
    expect(res.articles[1]).toMatchObject({
      url: "https://j.org/2",
      content: "<p>a &lt; b<br>c</p><p>d</p>",
      author: "Cy",
    });
    expect(res.articles[2]).toMatchObject({
      url: "https://e.org/3",
      content: "only",
      published: "",
    });
    expect(parseFeed('{"title": "x"}', "https://x.org", "rss")).toBeNull();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("parses rss and atom", () => {
    const rss = parseFeed(RSS, "https://b.com/feed", "podcast");
    expect(rss?.channel).toMatchObject({
      title: "Blog",
      link: "https://b.com/feed",
      ty: "podcast",
    });
    expect(rss?.articles[0]).toMatchObject({
      title: "P1",
      url: "https://b.com/1",
      audio_url: "https://b.com/1.mp3",
      content: "s1",
    });
    const atom = parseFeed(ATOM, "https://a.com/feed", "rss", "Mine");
    expect(atom?.channel.title).toBe("Mine");
    expect(atom?.articles[0]).toMatchObject({
      title: "E1",
      url: "https://a.com/1",
      content: "sum",
    });
    expect(parseFeed("<html></html>", "u", "rss")).toBeNull();
  });

  it("adds an OPDS catalog: the channel, no articles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(ATOM)),
    );
    expect(
      await invoke("add_channel", {
        url: "https://a.com/opds",
        ty: "opds",
        title: null,
      }),
    ).toBe(1);
    expect(await invoke("get_channels")).toMatchObject([
      { link: "https://a.com/opds", ty: "opds" },
    ]);
    expect(
      await invoke("get_articles", {
        feedLink: "https://a.com/opds",
        readStatus: null,
        starStatus: null,
      }),
    ).toEqual([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ metadata: { title: "Shelf" } })),
      ),
    );
    await invoke("add_channel", {
      url: "https://a.com/opds2",
      ty: "opds",
      title: null,
    });
    expect(await invoke("get_channels")).toMatchObject([
      { link: "https://a.com/opds" },
      { link: "https://a.com/opds2", title: "Shelf" },
    ]);
  });

  it("adds channel and manages articles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(RSS)),
    );
    expect(
      await invoke("add_channel", {
        url: "https://b.com/feed",
        ty: "rss",
        title: null,
      }),
    ).toBe(2);
    expect(
      await invoke("add_channel", {
        url: "https://b.com/feed",
        ty: "rss",
        title: null,
      }),
    ).toBe(0);
    expect(await invoke<{ title: string }[]>("get_channels")).toMatchObject([
      { title: "Blog" },
    ]);
    expect(await invoke("get_unread_num")).toEqual({ "https://b.com/feed": 2 });

    await invoke("update_article_read_status", {
      url: "https://b.com/1",
      status: 1,
    });
    await invoke("update_article_star_status", {
      url: "https://b.com/2",
      status: 1,
    });
    expect(await invoke("get_unread_num")).toEqual({ "https://b.com/feed": 1 });
    const starred = await invoke<{ url: string }[]>("get_articles", {
      feedLink: null,
      readStatus: null,
      starStatus: 1,
    });
    expect(starred.map((a) => a.url)).toEqual(["https://b.com/2"]);
    expect(
      await invoke("get_article_by_url", { url: "https://b.com/1" }),
    ).toMatchObject({ read_status: 1 });

    expect(
      await invoke("update_all_read_status", {
        feedLink: "https://b.com/feed",
        readStatus: 1,
      }),
    ).toBe(2);
    expect(await invoke("get_unread_num")).toEqual({});

    expect(await invoke("delete_channel", { link: "https://b.com/feed" })).toBe(
      1,
    );
    expect(await invoke("get_channels")).toEqual([]);
    expect(
      await invoke("get_articles", {
        feedLink: null,
        readStatus: null,
        starStatus: null,
      }),
    ).toEqual([]);
  });

  it("returns 0 when fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("CORS");
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      await invoke("add_channel", {
        url: "https://x.com/feed",
        ty: "rss",
        title: null,
      }),
    ).toBe(0);
    expect(
      await invoke("fetch_feed", { url: "https://x.com/feed" }),
    ).toBeNull();
  });

  it("falls back to the CORS proxy", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("https://b.com")) throw new TypeError("CORS");
      // the built-in proxy of dev/preview server tells itself by header
      if (input === "/__cors_proxy__")
        return new Response("Missing url", {
          status: 400,
          headers: { "X-Mdsilo-Cors-Proxy": "1" },
        });
      return new Response(RSS);
    });
    vi.stubGlobal("fetch", fetchMock);
    // default: the built-in proxy if detected
    expect(await getCorsProxy()).toBe("/__cors_proxy__?url={url}");
    expect(
      await invoke("fetch_feed", { url: "https://b.com/feed" }),
    ).toMatchObject({ channel: { title: "Blog" } });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/__cors_proxy__?url=https%3A%2F%2Fb.com%2Ffeed",
    );

    // custom proxy in settings
    await invoke("set_data", { key: "cors_proxy", value: "https://p.com/" });
    expect(
      await invoke("add_channel", {
        url: "https://b.com/feed",
        ty: "rss",
        title: null,
      }),
    ).toBe(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://p.com/https://b.com/feed",
    );

    // disabled
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await invoke("set_data", { key: "cors_proxy", value: "none" });
    fetchMock.mockClear();
    expect(
      await invoke("fetch_feed", { url: "https://b.com/feed" }),
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("uses the public proxy on static hosting", async () => {
    // static host: 404 (or index.html), w/o the proxy header
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith("https://b.com")) throw new TypeError("CORS");
      if (input === "/__cors_proxy__")
        return new Response("Not Found", { status: 404 });
      return new Response(RSS);
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await getCorsProxy()).toBe(PUBLIC_CORS_PROXY);
    expect(
      await invoke("fetch_feed", { url: "https://b.com/feed" }),
    ).toMatchObject({ channel: { title: "Blog" } });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://api.allorigins.win/raw?url=https%3A%2F%2Fb.com%2Ffeed",
    );
  });

  it("builds proxied url", () => {
    expect(proxiedUrl("https://p.com/?url={url}", "https://a.com/f?x=1")).toBe(
      "https://p.com/?url=https%3A%2F%2Fa.com%2Ff%3Fx%3D1",
    );
    expect(proxiedUrl("https://p.com/", "https://a.com/f")).toBe(
      "https://p.com/https://a.com/f",
    );
  });
});

/** read entries back from a stored zip, checking the crc */
async function readZip(blob: Blob): Promise<Record<string, string>> {
  // jsdom Blob has no arrayBuffer()
  const buf = new Uint8Array(
    await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    }),
  );
  const view = new DataView(buf.buffer);
  const end = buf.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const out: Record<string, string> = {};
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(p, true)).toBe(0x02014b50);
    const crc = view.getUint32(p + 16, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const offset = view.getUint32(p + 42, true);
    const name = decoder.decode(buf.slice(p + 46, p + 46 + nameLen));
    expect(view.getUint32(offset, true)).toBe(0x04034b50);
    const start = offset + 30 + view.getUint16(offset + 26, true);
    const data = buf.slice(start, start + size);
    expect(crc32(data)).toBe(crc);
    out[name] = decoder.decode(data);
    p += 46 + nameLen;
  }
  return out;
}

describe("backup", () => {
  it("computes crc32", async () => {
    const bytes = new TextEncoder().encode("123456789");
    expect(crc32(bytes)).toBe(0xcbf43926);
    // by parts, as of a Blob
    expect(crc32(bytes.slice(4), crc32(bytes.slice(0, 4)))).toBe(0xcbf43926);
    expect(await crc32Blob(new Blob([bytes]))).toBe(0xcbf43926);
  });

  it("zips Blobs as they are", async () => {
    const blob = await createZipOfBlobs([
      { name: "d/" },
      { name: "d/a.txt", data: "text" },
      { name: "d/b.bin", data: new Blob(["bytes"]) },
    ]);
    expect(await readZip(blob)).toEqual({
      "d/": "",
      "d/a.txt": "text",
      "d/b.bin": "bytes",
    });
  });

  it("restores a backup", async () => {
    await invoke("write_file", { filePath: "/w/a.md", text: "# A" });
    // text only: fake-indexeddb gives Blobs back as plain objects
    await invoke("write_file", { filePath: "/w/b/c.txt", text: "c" });
    const { blob } = await buildBackup();
    await invoke("write_file", { filePath: "/w/a.md", text: "changed" });
    await invoke("delete_files", { paths: ["/w/b"] });
    await invoke("write_file", { filePath: "/w/new.md", text: "kept" });
    await invoke("create_dir_recursive", { dirPath: "/gone" });
    await invoke("delete_files", { paths: ["/gone"] });

    expect(await restoreBackup(blob)).toBe(5);
    expect(await fs.readText("/w/a.md")).toBe("# A");
    expect(await fs.readText("/w/new.md")).toBe("kept");
    expect(await fs.readText("/w/b/c.txt")).toBe("c");
  });

  it("writes to a folder of the device", async () => {
    await invoke("write_file", { filePath: "/w/a/b.md", text: "b" });
    type Fake = { dirs: Record<string, Fake>; files: Record<string, string> };
    const handle = (node: Fake, name = "out"): unknown => ({
      name,
      getDirectoryHandle: async (n: string) =>
        handle((node.dirs[n] ??= { dirs: {}, files: {} }), n),
      getFileHandle: async (n: string) => ({
        createWritable: async () => ({
          write: async (data: Blob | string) => {
            node.files[n] = typeof data === "string" ? data : await data.text();
          },
          close: async () => undefined,
        }),
      }),
    });
    const root: Fake = { dirs: {}, files: {} };
    expect(await writeToFolder(handle(root) as never, "/w")).toBe(1);
    expect(root.dirs.w.dirs.a.files["b.md"]).toBe("b");
  });

  it("zips all files", async () => {
    await invoke("write_file", { filePath: "/w/笔记.md", text: "# 你好" });
    await invoke("write_file", { filePath: "/w/sub/.hidden", text: "h" });
    await invoke("create_dir_recursive", { dirPath: "/empty" });
    const { blob, count } = await buildBackup();
    // and the workspace data of /mdSilo: workspace.json, .gitignore
    expect(count).toBe(5);
    const files = await readZip(blob);
    expect(files).toEqual({
      "empty/": "",
      "mdSilo/": "",
      "mdSilo/.mdsilo/": "",
      "mdSilo/.mdsilo/.gitignore": "local/\n",
      "mdSilo/.mdsilo/local/": "",
      "mdSilo/.mdsilo/workspace.json": expect.stringContaining('"version": 1'),
      "mdSilo/reading/": "",
      "mdSilo/writing/": "",
      "mdSilo/writing/Welcome.md": expect.stringContaining("Welcome to mdSilo"),
      "w/": "",
      "w/sub/": "",
      "w/sub/.hidden": "h",
      "w/笔记.md": "# 你好",
    });
  });

  it("zips a folder with its name", async () => {
    await invoke("write_file", { filePath: "/w/a/b.md", text: "b" });
    const files = await readZip((await buildBackup("/w/a")).blob);
    expect(files).toEqual({ "a/": "", "a/b.md": "b" });
    await expect(buildBackup("/none")).rejects.toThrow();
  });

  it("exports backup by command", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    expect(await lastBackup()).toBeUndefined();
    expect(await invoke("export_backup")).toBe(3);
    expect(await lastBackup()).toBeGreaterThan(0);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(backupFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe(
      "mdsilo-backup-20260102-030405.zip",
    );
    vi.unstubAllGlobals();
  });
});

describe("listing by keys", () => {
  it("leaves the hidden ones out, unread", async () => {
    await invoke("write_file", { filePath: "/w/a.md", text: "a" });
    await invoke("write_file", { filePath: "/w/.h/b.md", text: "b" });
    await invoke("write_file", { filePath: "/w/.c.md", text: "c" });
    expect((await fs.readDir("/w", true)).map((e) => e.path)).toEqual([
      "/w/a.md",
    ]);
    expect((await fs.readDir("/w")).length).toBe(3);
    expect(await fs.listPaths("/w")).toEqual(["/w/.c.md", "/w/.h", "/w/a.md"]);
    expect((await fs.walk("/w", true)).map((e) => e.path)).toEqual(["/w/a.md"]);
    expect(await fs.exists("/w/.h/b.md")).toBe(true);
    expect(await fs.exists("/w/none")).toBe(false);
  });
});

describe("site data", () => {
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(300 * 1024 * 1024)).toBe("300 MB");
  });

  it("knows a full storage, and says so", async () => {
    const full = new DOMException("full", "QuotaExceededError");
    expect(isQuotaError(full)).toBe(true);
    expect(isQuotaError(new Error("x", { cause: full }))).toBe(true);
    expect(isQuotaError(new Error("x"))).toBe(false);
    expect(await reportQuotaError(new Error("x"))).toBe(false);
    expect(await reportQuotaError(full)).toBe(true);
    expect(document.body.textContent).toContain(
      "storage of this browser is full",
    );
  });

  it("reminds of a backup after a while, files changed", async () => {
    await fs.initFs();
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    // the first run only now: not yet
    expect(await backupReminderDue(now)).toBe(false);
    await put(KV, now - 20 * day, LAST_BACKUP_KEY);
    // nothing changed since
    await invoke("write_file", { filePath: "/w/a.md", text: "a" });
    expect(await backupReminderDue(now)).toBe(true);
    await put(KV, now + day, BACKUP_SNOOZE_KEY);
    expect(await backupReminderDue(now)).toBe(false);
    await put(KV, now - 1, LAST_BACKUP_KEY);
    await put(KV, 0, BACKUP_SNOOZE_KEY);
    expect(await backupReminderDue(now + 20 * day)).toBe(false);
  });

  it("clears it all", async () => {
    await invoke("write_file", { filePath: "/w/a.md", text: "a" });
    localStorage.setItem("lang", "es");
    await clearAllData();
    resetFsInit();
    expect(localStorage.getItem("lang")).toBeNull();
    expect(await fs.exists("/w/a.md")).toBe(false);
    expect(await get(KV, LAST_BACKUP_KEY)).toBeUndefined();
  });
});

describe("web dialogs", () => {
  const key = (k: string) =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key: k }));
  const button = (text: string) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === text,
    ) as HTMLButtonElement;

  it("asks and shows messages in the page", async () => {
    const yes = ask("Sure?", "Title");
    expect(document.querySelector("[role=alertdialog]")?.textContent).toContain(
      "TitleSure?",
    );
    button("OK").click();
    expect(await yes).toBe(true);
    const no = ask("Sure?");
    button("Cancel").click();
    expect(await no).toBe(false);
    const esc = ask("Sure?", { title: "T" });
    key("Escape");
    expect(await esc).toBe(false);
    const enter = ask("Sure?");
    key("Enter");
    expect(await enter).toBe(true);
    const msg = message("Done");
    expect(button("Cancel")).toBeUndefined();
    key("Escape");
    await msg;
    expect(document.querySelector("[data-testid=web-message-box]")).toBeNull();
  });

  it("creates a folder in the picker without a native prompt", async () => {
    const picked = open({ directory: true });
    // shown once the folders are read: not a fixed time, slower under load
    const input = await vi.waitFor(() => {
      const el = document.querySelector('[aria-label="New folder name"]');
      if (!el) throw new Error("no picker yet");
      return el as HTMLInputElement;
    });
    expect(input.parentElement!.style.display).toBe("none");
    button("+ New Folder").click();
    expect(input.parentElement!.style.display).toBe("flex");
    input.value = "x";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ); // closes the row only
    expect(input.parentElement!.style.display).toBe("none");
    expect(
      document.querySelector("[data-testid=web-file-picker]"),
    ).not.toBeNull();
    button("+ New Folder").click();
    input.value = "Fresh";
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    await vi.waitFor(async () =>
      expect(await isDir("/mdSilo/Fresh")).toBe(true),
    );
    button("Select Folder").click();
    expect(await picked).toBe("/mdSilo/Fresh");
  });
});

describe("isSecureProxy: keys sent to it encrypted", () => {
  it("https, or http on this computer only", async () => {
    const { isSecureProxy } = await import("./feed");
    for (const p of [
      "https://p.workers.dev/?url={url}",
      "http://localhost:8787/?url={url}",
      "http://127.0.0.1:8787/",
      "http://[::1]:8787/",
    ])
      expect(isSecureProxy(p)).toBe(true);
    for (const p of [
      "http://192.168.1.5:8787/?url={url}",
      "http://proxy.example.com/",
      "ftp://x/",
      "http://localhost.evil.com/",
    ])
      expect(isSecureProxy(p)).toBe(false);
  });
});
