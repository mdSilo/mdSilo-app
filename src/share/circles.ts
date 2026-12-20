import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { PathKind, Received, ShareItem } from "./api";

/**
 * Circles: invite-only groups sharing a catalog of books, searched here and
 * got from their holders (src-tauri/src/p2p/circle.rs, docs/p2p-sharing.md
 * §16).
 */
export type CircleInfo = {
  id: string;
  name: string;
  description: string;
  /** this device made it */
  creator: boolean;
  readOnly: boolean;
  members: number;
  books: number;
  /** the books this device publishes in it */
  mine: number;
  author: string;
  /** the books new since the user last looked at the circle */
  newBooks: number;
};

export type Holder = {
  author: string;
  name?: string | null;
  nodeIds: string[];
};

export type CircleBook = {
  circle: string;
  circleName: string;
  /** BLAKE3 of the file */
  hash: string;
  title: string;
  authors: string[];
  lang?: string | null;
  format?: string | null;
  size: number;
  name: string;
  bookHash?: string | null;
  /** BLAKE3 of a small JPEG of its cover */
  cover?: string | null;
  publishedAt: string;
  holders: Holder[];
  /** this device publishes it */
  mine: boolean;
  /** seen since the user last looked at the circle */
  new: boolean;
};

export type MemberInfo = {
  author: string;
  name?: string | null;
  nodeIds: string[];
  books: number;
  /** removed by the creator */
  blocked: boolean;
  /** this device */
  me: boolean;
  creator: boolean;
};

export const listCircles = () => invoke<CircleInfo[]>("circle_list");

export const createCircle = (name: string, description: string) =>
  invoke<CircleInfo>("circle_create", { name, description });

/** a member invite (to publish, and invite) or a read-only one */
export const inviteToCircle = (id: string, readOnly: boolean) =>
  invoke<string>("circle_invite", { id, readOnly });

export const joinCircle = (invite: string) =>
  invoke<CircleInfo>("circle_join", { invite });

export const leaveCircle = (id: string) => invoke<void>("circle_leave", { id });

export const publishInCircle = (id: string, items: ShareItem[]) =>
  invoke<number>("circle_publish", { id, items });

export const unpublishInCircle = (id: string, hashes: string[]) =>
  invoke<void>("circle_unpublish", { id, hashes });

/** what the books searched must be; any if left out */
export type CircleFilters = {
  format?: string;
  /** its first subtag, e.g. `en` */
  lang?: string;
  /** the books new since the user last looked only */
  newOnly?: boolean;
};

/** the formats and languages of the books of the circles, to filter by */
export type CircleFacets = { formats: string[]; langs: string[] };

/** searched here: the words go to nobody */
export const searchCircles = (
  query: string,
  circle?: string,
  filters: CircleFilters = {},
) =>
  invoke<CircleBook[]>("circle_search", {
    query,
    circle: circle || null,
    filters: {
      format: filters.format || null,
      lang: filters.lang || null,
      newOnly: !!filters.newOnly,
    },
  });

/** the circles looked at by the user: their books no longer new */
export const viewedCircles = (ids: string[]) =>
  invoke<void>("circle_viewed", { ids });

export const circleFacets = (circle?: string) =>
  invoke<CircleFacets | null>("circle_facets", { circle: circle || null }).then(
    (f) => f ?? { formats: [], langs: [] },
  );

/** a circle this big is close to sharing publicly, see docs/p2p-sharing.md §16.7 */
export const LARGE_CIRCLE = 500;

/** the name of a language, in the language of the app; the code if unknown */
export function langName(code: string, locale: string): string {
  try {
    return (
      new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code
    );
  } catch {
    return code;
  }
}

export const syncCircles = (id?: string) =>
  invoke<number>("circle_sync", { id: id || null });

/** `id`: of the download, made here, for its progress and to cancel it */
export const downloadFromCircle = (
  id: string,
  circle: string,
  hash: string,
  relayOk = false,
) => invoke<Received[]>("circle_download", { id, circle, hash, relayOk });

/** the members online, by node id: how each is reached */
export const onlineInCircle = (id: string) =>
  invoke<Record<string, PathKind> | null>("circle_online", { id }).then(
    (o) => o ?? {},
  );

export const circleMembers = (id: string) =>
  invoke<MemberInfo[] | null>("circle_members", { id }).then((m) => m ?? []);

/** by the creator: a member removed, or let back */
export const blockMember = (id: string, author: string, blocked: boolean) =>
  invoke<void>("circle_block", { id, author, blocked });

/** a new circle in place of this one, which is left: no member yet */
export const rebuildCircle = (id: string) =>
  invoke<CircleInfo>("circle_rebuild", { id });

const covers = new Map<string, Promise<string | undefined>>();
/** covers not got, by key: when, and from which holders online then; not
 * asked again for a while, unless another holder is online since */
const missed = new Map<string, { at: number; tried: Set<string> }>();
/** a cover not got is asked again after so long */
export const COVER_RETRY_MS = 60_000;
/** covers asked at once, at most: the others wait */
const COVERS_AT_ONCE = 4;
let asking = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (asking >= COVERS_AT_ONCE) {
    await new Promise<void>((go) => waiting.push(go));
  }
  asking += 1;
  try {
    return await work();
  } finally {
    asking -= 1;
    waiting.shift()?.();
  }
}

/**
 * The cover of a book of a circle, a data URL; got once, a few at once,
 * from the holders online first (`online`: node ids). Not got: not asked
 * again for a while, unless a holder not online then is now.
 */
export function circleCover(
  book: CircleBook,
  online: string[] = [],
): Promise<string | undefined> {
  if (!book.cover) return Promise.resolve(undefined);
  const key = book.cover;
  // got, or being got: whatever failed before
  const known = covers.get(key);
  if (known) return known;
  const miss = missed.get(key);
  if (
    miss &&
    Date.now() - miss.at < COVER_RETRY_MS &&
    online.every((id) => miss.tried.has(id))
  ) {
    return Promise.resolve(undefined);
  }
  const got = inTurn(() =>
    invoke<string>("circle_cover", {
      circle: book.circle,
      hash: book.hash,
      online,
    }),
  )
    .then((url) => {
      missed.delete(key);
      return url || undefined;
    })
    .catch(() => {
      // a holder online later may send it; those tried before kept
      covers.delete(key);
      const tried = new Set([...(missed.get(key)?.tried ?? []), ...online]);
      missed.set(key, { at: Date.now(), tried });
      return undefined;
    });
  covers.set(key, got);
  return got;
}

/** how the holders of a book are reached, the best: undefined if none is online */
export function reachOf(
  book: CircleBook,
  online: Record<string, PathKind>,
): PathKind | undefined {
  const kinds = book.holders.flatMap((h) =>
    h.nodeIds.map((n) => online[n]).filter(Boolean),
  );
  return (
    kinds.find((k) => k === "lan") ??
    kinds.find((k) => k === "direct") ??
    kinds.find((k) => k === "unknown") ??
    kinds.find((k) => k === "relay")
  );
}

/** told when a circle's catalog changed, by its id */
export const onCircles = (handler: (id: string) => void): Promise<UnlistenFn> =>
  listen<string>("p2p://circles", (e) => handler(e.payload));

/** a new id, for a download: hex */
export const downloadId = () =>
  Date.now().toString(16) + Math.floor(Math.random() * 0xffff).toString(16);

/** an invite pasted, with words around or broken over lines */
export function inviteIn(text: string): string | undefined {
  const match = /mdsilo-circle:[A-Za-z0-9_-]{20,}/.exec(
    text.replace(/[\r\n]+/g, ""),
  );
  return match?.[0];
}

/** the people holding a book, as shown */
export const holdersOf = (book: CircleBook) =>
  book.holders.map((h) => h.name || h.author.slice(0, 8));

/** the holders shown: the first few, how many others */
export const HOLDERS_SHOWN = 3;
export function holdersShown(names: string[]) {
  return names.length > HOLDERS_SHOWN + 1
    ? {
        names: names.slice(0, HOLDERS_SHOWN),
        others: names.length - HOLDERS_SHOWN,
      }
    : { names, others: 0 };
}

/** how a member is reached, best first: a better path kept over a worse */
const PATH_RANK: Record<PathKind, number> = {
  lan: 0,
  direct: 1,
  unknown: 2,
  relay: 3,
};

/** The members online of several circles: each by its best path. */
export function bestPaths(
  found: Record<string, PathKind>[],
): Record<string, PathKind> {
  const best: Record<string, PathKind> = {};
  for (const one of found) {
    for (const [id, kind] of Object.entries(one)) {
      if (!best[id] || PATH_RANK[kind] < PATH_RANK[best[id]]) best[id] = kind;
    }
  }
  return best;
}
