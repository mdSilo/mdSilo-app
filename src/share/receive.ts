import { annotationsPathOf } from "@/reader/annotations/annotations";
import { RELAY_LIMIT, type PathKind, type Preview, type Received } from "./api";

/** the bytes a share tells it holds, its annotations too */
export const totalOf = (preview: Preview) =>
  preview.manifest.items.reduce((sum, i) => sum + i.size, 0);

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
    annotations: received.filter((r) => r.kind === "annotations" && r.forName),
  };
}
