import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Received, ShareItem } from "./api";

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
  publishedAt: string;
  holders: Holder[];
  /** this device publishes it */
  mine: boolean;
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

/** searched here: the words go to nobody */
export const searchCircles = (query: string, circle?: string) =>
  invoke<CircleBook[]>("circle_search", { query, circle: circle || null });

export const syncCircles = (id?: string) =>
  invoke<number>("circle_sync", { id: id || null });

/** `id`: of the download, made here, for its progress and to cancel it */
export const downloadFromCircle = (
  id: string,
  circle: string,
  hash: string,
  relayOk = false,
) => invoke<Received[]>("circle_download", { id, circle, hash, relayOk });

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
