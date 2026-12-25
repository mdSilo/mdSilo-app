import { useCallback, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { joinPath } from "@/workspace/util";
import { DATA_DIR, localDirOf } from "@/workspace/layout";
import type { BookDoc } from "../document";
import type { BookEntry } from "./library";

/**
 * The covers of the books, small:
 *   .mdsilo/local/covers/<id>.jpg  of the book, made when opened; this device only
 *   .mdsilo/covers/<id>.jpg        chosen by the user, synced
 */
export const COVER_HEIGHT = 320;

/** The images a cover can be chosen from. */
export const COVER_EXTS = ["jpg", "jpeg", "png", "webp", "gif"];

export const coverPathOf = (ws: string, hash: string) =>
  joinPath(localDirOf(ws), "covers", `${hash}.jpg`);
export const customCoverPathOf = (ws: string, hash: string) =>
  joinPath(ws, DATA_DIR, "covers", `${hash}.jpg`);

/** A smaller JPEG of the image, if the browser can draw it. */
async function thumbnail(blob: Blob): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== "function") return undefined;
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, COVER_HEIGHT / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((resolve) =>
    canvas.toBlob((b) => resolve(b ?? undefined), "image/jpeg", 0.8),
  );
}

/** Cache the cover of a book, unless it is there already. */
export async function cacheCover(
  ws: string,
  hash: string,
  book: Pick<BookDoc, "getCover">,
): Promise<boolean> {
  const path = coverPathOf(ws, hash);
  if (await invoke<boolean>("file_exist", { filePath: path })) return true;
  try {
    const cover = await book.getCover();
    const small = cover ? await thumbnail(cover) : undefined;
    if (!small) return false;
    const data = Array.from(new Uint8Array(await small.arrayBuffer()));
    return await invoke<boolean>("write_file_bytes", { filePath: path, data });
  } catch (e) {
    console.warn("No cover of the book", e);
    return false;
  }
}

/** Make an image file the cover of a book. */
export async function setCustomCover(
  ws: string,
  hash: string,
  imagePath: string,
): Promise<boolean> {
  const data = await invoke<ArrayBuffer | number[]>("read_file_bytes", {
    filePath: imagePath,
  });
  const bytes = data instanceof ArrayBuffer ? data : new Uint8Array(data);
  const small = await thumbnail(new Blob([bytes]));
  if (!small) return false;
  const out = Array.from(new Uint8Array(await small.arrayBuffer()));
  return invoke<boolean>("write_file_bytes", {
    filePath: customCoverPathOf(ws, hash),
    data: out,
  });
}

/** Remove the covers of some books: chosen and cached. */
export async function deleteCovers(ws: string, hashes: string | string[]) {
  const paths = [hashes]
    .flat()
    .flatMap((hash) => [customCoverPathOf(ws, hash), coverPathOf(ws, hash)]);
  await invoke("delete_files", { paths });
}

/**
 * An URL of the cover of a book, to revoke once shown; undefined if none:
 * the one chosen, else the one of the book cached. By the hash alone, the
 * cover cached.
 */
export async function coverUrl(
  ws: string,
  book: string | Pick<BookEntry, "hash" | "cover">,
): Promise<string | undefined> {
  const { hash, cover } =
    typeof book === "string" ? { hash: book, cover: undefined } : book;
  if (cover === "none") return undefined;
  const path =
    cover === "custom" ? customCoverPathOf(ws, hash) : coverPathOf(ws, hash);
  if (!(await invoke<boolean>("file_exist", { filePath: path })))
    return undefined;
  const data = await invoke<ArrayBuffer | number[]>("read_file_bytes", {
    filePath: path,
  });
  const bytes = data instanceof ArrayBuffer ? data : new Uint8Array(data);
  return URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
}

/** The covers read at once: many calls in flight may lose one, see books_state. */
const COVERS_AT_ONCE = 16;
/** The covers kept once not shown any more, e.g. to scroll back. */
const COVERS_KEPT = 200;

type CoverBook = Pick<BookEntry, "hash" | "cover">;
type CoverEntry = {
  book: CoverBook;
  url?: string;
  /** read, there or not; else to read (again) */
  loaded: boolean;
  /** the last read of it: an earlier one done later is dropped */
  turn: number;
  /** told once it is read: the components showing it */
  users: Set<() => void>;
};

/**
 * The covers of the books shown, read as they show and dropped a while after:
 * not those of the whole library in memory.
 */
export class Covers {
  // in the order last shown: the first ones dropped first
  private entries = new Map<string, CoverEntry>();
  private queue: CoverEntry[] = [];
  private loading = 0;

  constructor(private ws: string | undefined) {}

  private key = (book: CoverBook) => `${book.hash}:${book.cover ?? ""}`;

  /** The URL of the cover, if read and there is one. */
  url(book: CoverBook): string | undefined {
    return this.entries.get(this.key(book))?.url;
  }

  /** Read the cover, kept while in use. @returns to stop using it */
  use(book: CoverBook, onChange: () => void): () => void {
    const key = this.key(book);
    const entry = this.entries.get(key) ?? {
      book: { hash: book.hash, cover: book.cover },
      loaded: false,
      turn: 0,
      users: new Set(),
    };
    this.entries.delete(key);
    this.entries.set(key, entry);
    entry.users.add(onChange);
    if (!entry.loaded) this.load(entry);
    return () => {
      entry.users.delete(onChange);
      this.trim();
    };
  }

  /** Read the covers again, those of the books given or all: they changed. */
  refresh(hashes?: Iterable<string>) {
    const only = hashes && new Set(hashes);
    for (const [key, entry] of [...this.entries]) {
      if (only && !only.has(entry.book.hash)) continue;
      if (entry.users.size === 0) this.drop(key, entry);
      else {
        // the old one shown meanwhile
        entry.loaded = false;
        this.load(entry);
      }
    }
  }

  /** Drop all of them. */
  clear() {
    for (const [key, entry] of [...this.entries]) this.drop(key, entry);
    this.queue = [];
  }

  private drop(key: string, entry: CoverEntry) {
    this.entries.delete(key);
    if (entry.url) URL.revokeObjectURL(entry.url);
    entry.url = undefined;
    entry.loaded = false;
  }

  private trim() {
    let over = -COVERS_KEPT;
    for (const entry of this.entries.values()) if (!entry.users.size) over++;
    for (const [key, entry] of this.entries) {
      if (over <= 0) return;
      if (entry.users.size) continue;
      this.drop(key, entry);
      over--;
    }
  }

  private load(entry: CoverEntry) {
    if (!this.queue.includes(entry)) this.queue.push(entry);
    this.next();
  }

  private next() {
    while (this.ws && this.loading < COVERS_AT_ONCE && this.queue.length) {
      const entry = this.queue.shift()!;
      // scrolled away already, or read meanwhile
      if (entry.loaded || entry.users.size === 0) continue;
      entry.loaded = true;
      const turn = ++entry.turn;
      this.loading++;
      void coverUrl(this.ws, entry.book)
        .catch(() => undefined)
        .then((url) => {
          this.loading--;
          if (
            this.entries.get(this.key(entry.book)) !== entry ||
            entry.turn !== turn
          ) {
            // dropped, or read again, meanwhile
            if (url) URL.revokeObjectURL(url);
          } else {
            const old = entry.url;
            entry.url = url;
            entry.users.forEach((tell) => tell());
            if (old) URL.revokeObjectURL(old);
          }
          this.next();
        });
    }
  }
}

const noCover = () => () => {};

/** The URL of the cover of a book, once read; read while it is shown. */
export function useCoverUrl(
  covers: Covers,
  book: CoverBook | undefined,
): string | undefined {
  const hash = book?.hash;
  const cover = book?.cover;
  const subscribe = useCallback(
    (tell: () => void) =>
      hash ? covers.use({ hash, cover }, tell) : noCover(),
    [covers, hash, cover],
  );
  return useSyncExternalStore(subscribe, () =>
    hash ? covers.url({ hash, cover }) : undefined,
  );
}
