import { invoke } from "@tauri-apps/api/core";
import { isTauri, isWeb } from "@/workspace/util";
import { bookFormatOf, type BookDoc, type TOCItem } from "./document";

/**
 * The text of a book in the full-text search of the workspace (see
 * src-tauri/src/index): by sections, found as `book:<id>#<cfi>`. Once per
 * book, in the background: on the desktop read from the file in Rust
 * (src-tauri/src/ebook), as soon as it is in the library; else of the book
 * opened. Not the books of pages (PDF, comics): their text is not at hand
 * without rendering them.
 */
export const MAX_SECTION_TEXT = 200_000;

/** The formats Rust reads (src-tauri/src/ebook), as foliate-js does. */
const READ_IN_RUST = new Set(["EPUB", "MOBI", "AZW", "AZW3", "FB2", "FBZ"]);

/** The book file is read in Rust: its metadata, cover and text. */
export const readsInRust = (path: string) =>
  isTauri && !isWeb && READ_IN_RUST.has(bookFormatOf(path) ?? "");

/** The label of each section, of the table of contents. */
export function sectionLabels(book: BookDoc): Map<number, string> {
  const labels = new Map<number, string>();
  const ids = new Map(book.sections.map((s, i) => [s.id, i]));
  const walk = (items?: TOCItem[] | null) => {
    for (const item of items ?? []) {
      const [id] = book.splitTOCHref?.(item.href) ?? [];
      const index = typeof id === "number" ? id : ids.get(String(id));
      if (index !== undefined && !labels.has(index) && item.label?.trim())
        labels.set(index, item.label.trim());
      walk(item.subitems);
    }
  };
  walk(book.toc);
  // a section without its own entry: of the one before
  let last = "";
  book.sections.forEach((_, i) => {
    if (labels.has(i)) last = labels.get(i)!;
    else if (last) labels.set(i, last);
  });
  return labels;
}

const BLOCKS = new Set([
  "p",
  "div",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "blockquote",
  "pre",
  "li",
  "ul",
  "ol",
  "dl",
  "dt",
  "dd",
  "table",
  "tr",
  "td",
  "th",
  "figure",
  "figcaption",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

/** The text of a document, the blocks apart: no words run together. */
export function textOf(doc: Document): string {
  const body = doc.body ?? doc.documentElement;
  if (!body) return "";
  const blockOf = (node: Node) => {
    let el = node.parentElement;
    while (el && el !== body && !BLOCKS.has(el.localName))
      el = el.parentElement;
    return el;
  };
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let out = "";
  let lastBlock: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const block = blockOf(node);
    if (out && block !== lastBlock) out += " ";
    out += node.nodeValue ?? "";
    lastBlock = block;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** The CFI of a section, as foliate-js makes them. */
export const sectionCfi = (book: BookDoc, index: number) =>
  book.sections[index]?.cfi ?? `epubcfi(/6/${(index + 1) * 2})`;

let running: Promise<void> | undefined;

/**
 * Index the text of the book, unless it is already; again if `force`, e.g.
 * the book written again. Of its file at `path` if Rust reads it, else of
 * the book opened, if given.
 */
export function indexBookText(
  hash: string,
  title: string,
  book: BookDoc | undefined,
  force = false,
  path?: string,
): Promise<void> {
  const run = async () => {
    if (path && readsInRust(path)) {
      const done = await invoke<boolean>("book_index_text", {
        filePath: path,
        hash,
        title,
        force,
      }).catch(() => false);
      if (done) return;
    }
    if (!book || book.rendition?.layout === "pre-paginated") return;
    if (
      !force &&
      (await invoke<boolean>("index_book_indexed", { hash }).catch(() => true))
    )
      return;
    const labels = sectionLabels(book);
    const sections: { cfi: string; label: string; text: string }[] = [];
    for (const [i, section] of book.sections.entries()) {
      if (!section.createDocument) continue;
      try {
        const doc = await section.createDocument();
        const text = textOf(doc).slice(0, MAX_SECTION_TEXT);
        if (text)
          sections.push({
            cfi: `${sectionCfi(book, i)}`,
            label: labels.get(i) ?? "",
            text,
          });
      } catch {
        // a section failing: the others still
      }
      // let the page breathe
      await new Promise((r) => setTimeout(r, 0));
    }
    if (sections.length > 0)
      await invoke("index_book", { hash, title, sections });
  };
  return inTurn(run);
}

/** One book, or one batch of them, at a time. */
function inTurn(run: () => Promise<void>): Promise<void> {
  const next = (running ?? Promise.resolve()).then(run, run).catch((e) => {
    console.warn("Failed to index the text of the book", e);
  });
  running = next;
  return next;
}

/** The books indexed by a call: each is committed to the index at once. */
const INDEX_AT_ONCE = 50;

/**
 * Index the texts of the books of the library, of their files, those Rust
 * reads and not indexed yet: in batches, until `stopped`.
 */
export async function indexBookFiles(
  books: { hash: string; title: string; path: string }[],
  stopped: () => boolean,
): Promise<void> {
  const todo = books.filter((book) => readsInRust(book.path));
  for (let i = 0; i < todo.length && !stopped(); i += INDEX_AT_ONCE) {
    const batch = todo
      .slice(i, i + INDEX_AT_ONCE)
      .map(({ hash, title, path }) => ({ hash, title, filePath: path }));
    await inTurn(() => invoke("books_index_text", { books: batch }));
  }
}
