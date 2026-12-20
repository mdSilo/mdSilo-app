import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauri, isWeb } from "@/workspace/env";

/**
 * Books shared peer to peer, by the commands of src-tauri/src/p2p: desktop
 * only, see docs/p2p-sharing.md.
 */
export const canShare = isTauri && !isWeb;

export type ShareItem = {
  path: string;
  title?: string;
  authors?: string[];
  /** its annotations file, to share with it */
  annotations?: string;
};

export type ShareInfo = {
  id: string;
  /** sent to this device (its name or id), not given as a code */
  to?: string | null;
  /** the code to give, `mdsilo:blob…` */
  ticket: string;
  titles: string[];
  /** unix seconds */
  createdAt: number;
  /** unix seconds; none: until stopped */
  expiresAt?: number | null;
  /** got by at most so many devices; none: by any who has the code */
  maxDownloads?: number | null;
  /** the devices that got it so far */
  downloads: number;
};

export type ManifestItem = {
  kind: "book" | "annotations";
  name: string;
  size: number;
  title?: string;
  authors?: string[];
  format?: string;
  bookHash?: string;
  /** of annotations: the name of their book */
  for?: string;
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

export type Received = {
  kind: "book" | "annotations";
  name: string;
  path: string;
  size: number;
  /** of annotations: the name of their book, as received; none if their
   * book was not got, e.g. in the library already */
  forName?: string | null;
  /** of annotations: the name of their book in the manifest */
  book?: string | null;
};

export type Progress = {
  id: string;
  done: number;
  total: number;
  path: PathKind;
};

export const shareBooks = (
  items: ShareItem[],
  options: {
    fromName?: string;
    expiresIn?: number;
    maxDownloads?: number;
  } = {},
) => invoke<ShareInfo>("share_create", { items, ...options });

export const listShares = () => invoke<ShareInfo[]>("share_list");

export const stopSharing = (id: string) => invoke<void>("share_revoke", { id });

export const previewShare = (ticket: string) =>
  invoke<Preview>("receive_preview", { ticket });

/** the error of a transfer stopped as it went through a relay */
export const RELAY_STOP = "p2p:relay";

/** at most got through a relay without asking, see docs/p2p-sharing.md §7 */
export const RELAY_LIMIT = 20 << 20;

/** `items`: the names of the manifest's items to get; all if left out */
export const receiveShare = (id: string, relayOk = false, items?: string[]) =>
  invoke<Received[]>("receive_start", { id, relayOk, items });

/** a device of mdSilo in the local network */
export type NearbyDevice = {
  id: string;
  name?: string | null;
  /** it takes books sent */
  accepting: boolean;
  /** one of one's own devices */
  mine: boolean;
};

/** books offered by another device, to accept or not */
export type OfferEvent = {
  id: string;
  /** the node id of the sender */
  from: string;
  fromName?: string | null;
  /** a device of one's own: taken without asking */
  mine: boolean;
  titles: string[];
  size: number;
  ticket: string;
};

export type Sent = {
  accepted: boolean;
  /** declined: `declined`, `off`, `busy`, `timeout`, `invalid` */
  reason?: string | null;
};

/** The devices nearby, the node started to find them (and be found). */
export const nearbyDevices = () => invoke<NearbyDevice[]>("p2p_nearby");

/** Books sent to a device, its answer waited for (up to two minutes). */
/** `id`: to cancel by `cancelSending` while waiting for the device */
export const sendBooks = (
  items: ShareItem[],
  to: string,
  toName?: string,
  id?: string,
) => invoke<Sent>("send_books", { items, to, toName, id });

/** books being sent not offered any more, their share stopped */
export const cancelSending = (id: string) =>
  invoke<void>("send_cancel", { id });

export const answerOffer = (id: string, accept: boolean) =>
  invoke<void>("offer_answer", { id, accept });

export const onOffer = (
  handler: (offer: OfferEvent) => void,
): Promise<UnlistenFn> =>
  listen<OfferEvent>("p2p://offer", (e) => handler(e.payload));

/** the QR code of a text, SVG */
export const qrOf = (text: string) => invoke<string>("p2p_qr", { text });

/** a data URL of SVG, to show in an img */
export const svgUrl = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** expiries to choose from, in seconds; 0 until stopped */
export const EXPIRIES = [60 * 60, 24 * 60 * 60, 7 * 24 * 60 * 60, 0];
export const DEFAULT_EXPIRY = 24 * 60 * 60;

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
