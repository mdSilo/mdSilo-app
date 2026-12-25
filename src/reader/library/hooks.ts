import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri, isWeb } from "@/workspace/util";
import { indexBookFiles, readsInRust } from "../bookIndex";
import { openBookBrief } from "../document";
import { readBookFile } from "../readerStore";
import { cacheCover, COVER_HEIGHT, coverPathOf, Covers } from "./covers";
import type { ShelfBook } from "./shelf";
import {
  bookMetaOf,
  isImportable,
  saveBookMetas,
  type BookEntry,
  type BookMeta,
} from "./library";

/**
 * The metadata of a book file and its cover cached (unless one is chosen):
 * read in Rust if it can (src-tauri/src/ebook), else of the book opened here.
 */
export async function readBook(
  ws: string,
  book: ShelfBook,
): Promise<{ made: boolean; meta: BookMeta }> {
  if (readsInRust(book.path)) {
    const info = await invoke<{ meta: BookMeta; cover: boolean } | null>(
      "book_info",
      {
        filePath: book.path,
        coverPath: book.cover ? null : coverPathOf(ws, book.hash),
      },
    ).catch(() => null);
    if (info) return { made: !book.cover && info.cover, meta: info.meta };
  }
  // drawn at twice the size kept: smoother once made smaller
  const doc = await openBookBrief(
    await readBookFile(book.path),
    COVER_HEIGHT * 2,
  );
  try {
    const made = !book.cover && (await cacheCover(ws, book.hash, doc));
    return { made, meta: bookMetaOf(doc, book.path) };
  } finally {
    await doc.destroy?.();
  }
}

/** The books Rust reads at once, off the main thread. */
const READ_AT_ONCE = 4;
/**
 * The books opened here at once. On the desktop, two are hardly faster than
 * one (PDFs, drawn on the main thread); on the web, all the books are.
 */
const OPEN_AT_ONCE = isWeb ? 2 : 1;
/** The books read are saved and shown after this, then less and less often. */
const FIRST_BATCH_MS = 1000;
const MAX_BATCH_MS = 10_000;

// the books opened for a cover they have not: not again in this session,
// opening one is slow (parsed whole, on the main thread)
const coverless = new Set<string>();

/**
 * The covers of the books, read as they show: chosen, or cached; the missing
 * ones made, of the books here only. On the way, the metadata of the books
 * never read: written unless edited.
 * @param version changed to show the covers again, e.g. one chosen
 */
export function useCovers(
  ws: string | undefined,
  books: ShelfBook[] | undefined,
  version: number,
  onMeta: (entries: Map<string, BookEntry>) => void,
): Covers {
  const onMetaRef = useRef(onMeta);
  onMetaRef.current = onMeta;
  // once per book and cover, not per change of the books
  const key = books?.map((b) => `${b.hash}:${b.cover ?? ""}`).join(",");
  const covers = useMemo(() => new Covers(ws), [ws]);
  useEffect(() => () => covers.clear(), [covers]);
  const versionRef = useRef(version);
  useEffect(() => {
    if (versionRef.current === version) return;
    versionRef.current = version;
    covers.refresh();
  }, [covers, version]);
  useEffect(() => {
    if (!ws || !books) return;
    let cancelled = false;
    (async () => {
      const todo = books.filter(
        (book) =>
          book.here &&
          (!book.metaRead ||
            (!book.coverCached &&
              !book.cover &&
              !coverless.has(`${ws}:${book.hash}`))),
      );
      const titles = new Map(books.map((b) => [b.hash, b.title]));
      // read some at a time, saved and shown by batches: each save writes the
      // whole library, each change shown sorts and draws the whole shelf
      const metas = new Map<string, BookMeta>();
      const made: ShelfBook[] = [];
      let wait = FIRST_BATCH_MS;
      let last = Date.now();
      let saving: Promise<void> | undefined;
      const save = async () => {
        const batch = new Map(metas);
        const drawn = made.splice(0);
        metas.clear();
        const entries = await saveBookMetas(ws, batch).catch((e: unknown) => {
          console.warn("The metadata of the books was not saved", e);
          return new Map<string, BookEntry>();
        });
        for (const [hash, entry] of entries) titles.set(hash, entry.title);
        if (cancelled) return;
        if (entries.size) onMetaRef.current(entries);
        if (drawn.length) covers.refresh(drawn.map((book) => book.hash));
      };
      const read = async (book: ShelfBook) => {
        try {
          const info = await readBook(ws, book);
          metas.set(book.hash, info.meta);
          if (info.made) made.push(book);
          else if (!book.cover) coverless.add(`${ws}:${book.hash}`);
        } catch {
          // no cover, no metadata of a book failing to open
          coverless.add(`${ws}:${book.hash}`);
        }
        if (!saving && metas.size && Date.now() - last >= wait) {
          wait = Math.min(wait * 2, MAX_BATCH_MS);
          saving = save().finally(() => {
            saving = undefined;
            last = Date.now();
          });
        }
      };
      const each = async (list: ShelfBook[], atOnce: number) => {
        let next = 0;
        const work = async () => {
          while (!cancelled && next < list.length) await read(list[next++]);
        };
        await Promise.all(Array.from({ length: atOnce }, work));
      };
      await each(
        todo.filter((b) => readsInRust(b.path)),
        READ_AT_ONCE,
      );
      // opened here, on the main thread
      await each(
        todo.filter((b) => !readsInRust(b.path)),
        OPEN_AT_ONCE,
      );
      await saving;
      // the rest, those read before the library was left too
      if (metas.size) await save();
      // their text for the search, of the files read in Rust: the books
      // found without being opened; the ones indexed already skipped
      await indexBookFiles(
        books
          .filter((book) => book.here)
          .map((b) => ({ ...b, title: titles.get(b.hash) ?? b.title })),
        () => cancelled,
      );
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, key, version]);
  return covers;
}

/**
 * `data-scrolling` on the element as it scrolls, removed once it stops: the
 * covers drawn with a cheaper filter meanwhile (styles.css).
 */
export function useScrolling(el: HTMLElement | null) {
  useEffect(() => {
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      if (!timer) el.dataset.scrolling = "";
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        delete el.dataset.scrolling;
      }, 150);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
      delete el.dataset.scrolling;
    };
  }, [el]);
}

/** A book file dropped in: by its path (desktop), or its data (web). */
/** A book dropped in: its path on the desktop; on the web, the file as it is (not read into memory). */
export type DroppedBook =
  { path: string } | { name: string; data: Uint8Array | Blob };

/**
 * The book files dropped on the element from the device: on the desktop by
 * the webview (its paths), on the web by the page (its data). Other files
 * are left out.
 */
export function useBookDrop(
  target: React.RefObject<HTMLElement | null>,
  onDrop: (books: DroppedBook[], skipped: number) => void,
) {
  const [dragging, setDragging] = useState(false);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  useEffect(() => {
    if (isTauri) {
      let unlisten: (() => void) | undefined;
      let gone = false;
      void import("@tauri-apps/api/webview")
        .then(({ getCurrentWebview }) =>
          getCurrentWebview().onDragDropEvent(({ payload }) => {
            if (payload.type === "over" || payload.type === "enter") {
              setDragging(true);
            } else if (payload.type === "drop") {
              setDragging(false);
              const books = payload.paths.filter(isImportable);
              if (payload.paths.length)
                onDropRef.current(
                  books.map((path) => ({ path })),
                  payload.paths.length - books.length,
                );
            } else {
              setDragging(false);
            }
          }),
        )
        .then((fn) => {
          if (gone) fn();
          else unlisten = fn;
        })
        .catch(() => undefined);
      return () => {
        gone = true;
        unlisten?.();
      };
    }
    const el = target.current;
    if (!el) return;
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      // left the element, not into a child of it
      if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))
        return;
      setDragging(false);
    };
    const drop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const books = files.filter((f) => isImportable(f.name));
      const data = books.map((f) => ({ name: f.name, data: f as Blob }));
      if (files.length) onDropRef.current(data, files.length - books.length);
    };
    el.addEventListener("dragover", over);
    el.addEventListener("dragleave", leave);
    el.addEventListener("drop", drop);
    return () => {
      el.removeEventListener("dragover", over);
      el.removeEventListener("dragleave", leave);
      el.removeEventListener("drop", drop);
    };
  }, [target]);

  return dragging;
}
