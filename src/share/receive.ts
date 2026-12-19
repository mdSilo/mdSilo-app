import { annotationsPathOf } from "@/reader/annotations/annotations";
import { RELAY_LIMIT, type PathKind, type Preview, type Received } from "./api";

/**
 * Got through a relay without asking: small enough, see docs/p2p-sharing.md §7.
 * A share reached directly is got as such, and stopped if it falls back to
 * a relay while too big.
 */
export const relayOkOf = (total: number, limit = RELAY_LIMIT) => total <= limit;

/** asked before getting it: on a relay, and too big for one */
export const asksRelay = (path: PathKind, total: number, limit = RELAY_LIMIT) =>
  path === "relay" && !relayOkOf(total, limit);

/** a name made fit for a file name, e.g. of the sender */
const fileSafe = (name: string) =>
  [...name]
    .map((c) => (c.charCodeAt(0) < 0x20 || '\\/:*?"<>|'.includes(c) ? "_" : c))
    .join("")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 40) || "peer";

/**
 * Where annotations received go, beside their book: its annotations file
 * if it has none, else `<book>.from-<sender>.md`, not merged; undefined if
 * that is taken too.
 */
export async function annotationsTargetOf(
  bookPath: string,
  from: string,
  exists: (path: string) => Promise<boolean>,
): Promise<string | undefined> {
  const own = annotationsPathOf(bookPath);
  if (!(await exists(own))) return own;
  const base = `${bookPath}.from-${fileSafe(from)}`;
  for (let i = 0; i < 100; i++) {
    const path = i === 0 ? `${base}.md` : `${base}-${i}.md`;
    if (!(await exists(path))) return path;
  }
  return undefined;
}

/** The books received first, then their annotations, with their book's name. */
export function splitReceived(received: Received[]) {
  return {
    books: received.filter((r) => r.kind === "book"),
    annotations: received.filter(
      (r) => r.kind === "annotations" && (r.forName || r.book),
    ),
  };
}

/**
 * The names of the items to get: the books chosen, and the annotations of
 * those and of the books in the library already (put beside the reader's
 * copy). Annotations of a book neither got nor here are left out.
 */
export function itemsToGet(
  preview: Preview,
  chosen: ReadonlySet<string>,
  inLibrary: { has: (name: string) => boolean },
): string[] {
  return preview.manifest.items
    .filter((i) =>
      i.kind === "book"
        ? chosen.has(i.name)
        : !!i.for && (chosen.has(i.for) || inLibrary.has(i.for)),
    )
    .map((i) => i.name);
}

/** the bytes of the items named */
export const sizeOf = (preview: Preview, names: readonly string[]) =>
  preview.manifest.items
    .filter((i) => names.includes(i.name))
    .reduce((sum, i) => sum + i.size, 0);

/** the books of a share got by default: those not in the library */
export const chosenOf = (
  preview: Preview,
  inLibrary: { has: (name: string) => boolean },
) =>
  new Set(
    preview.manifest.items
      .filter((i) => i.kind === "book" && !inLibrary.has(i.name))
      .map((i) => i.name),
  );
