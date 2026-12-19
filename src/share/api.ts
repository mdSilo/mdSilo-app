import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauri, isWeb } from "@/workspace/env";

/**
 * Books shared peer to peer, by the commands of src-tauri/src/p2p: desktop
 * only, see docs/p2p-sharing.md.
 */
export const canShare = isTauri && !isWeb;

export type ShareItem = { path: string; title?: string; authors?: string[] };

export type ShareInfo = {
  id: string;
  /** the code to give, `mdsilo:blob…` */
  ticket: string;
  titles: string[];
  /** unix seconds */
  createdAt: number;
  /** unix seconds; none: until stopped */
  expiresAt?: number | null;
};

export type ManifestItem = {
  kind: "book" | "annotations";
  name: string;
  size: number;
  title?: string;
  authors?: string[];
  format?: string;
  bookHash?: string;
};

export type Manifest = {
  version: number;
  from: { name?: string };
  createdAt: string;
  items: ManifestItem[];
};

/** how the sender is reached */
export type PathKind = "lan" | "direct" | "relay" | "unknown";

export type Preview = {
  id: string;
  manifest: Manifest;
  /** the node id of the sender */
  peer: string;
  path: PathKind;
};

export type Received = { name: string; path: string; size: number };

export type Progress = { id: string; done: number; total: number };

export const shareBooks = (
  items: ShareItem[],
  options: { fromName?: string; expiresIn?: number } = {},
) => invoke<ShareInfo>("share_create", { items, ...options });

export const listShares = () => invoke<ShareInfo[]>("share_list");

export const stopSharing = (id: string) => invoke<void>("share_revoke", { id });

export const previewShare = (ticket: string) =>
  invoke<Preview>("receive_preview", { ticket });

export const receiveShare = (id: string) =>
  invoke<Received[]>("receive_start", { id });

export const cancelReceive = (id: string) =>
  invoke<void>("receive_cancel", { id });

export const clearReceived = (id: string) =>
  invoke<void>("receive_clear", { id });

export const onProgress = (
  handler: (progress: Progress) => void,
): Promise<UnlistenFn> =>
  listen<Progress>("p2p://progress", (e) => handler(e.payload));

/**
 * The share code of a text pasted, e.g. with words around, or broken over
 * lines by a chat app: the line breaks dropped, the spaces kept.
 */
export function ticketIn(text: string): string | undefined {
  const match = /(?:mdsilo:)?blob[a-z2-7]{20,}/i.exec(
    text.replace(/[\r\n]+/g, ""),
  );
  return match?.[0];
}

/** `12.3 MB` */
export function formatSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${units[unit]}`;
}

/** the first characters of a node id, to tell nodes apart */
export const shortId = (id: string) => id.slice(0, 8);
