import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BaseModal } from "@/ui/BaseModal";
import { Spinner } from "@/ui/ui";
import { tk, tn, useT } from "@/i18n";
import { annotationsPathOf } from "@/reader/annotations/annotations";
import {
  EXPIRIES,
  shareBooks,
  stopSharing,
  type ShareInfo,
  type ShareItem,
} from "./api";
import { useShareConfig } from "./config";
import ShareCode from "./ShareCode";

const EXPIRY_LABELS: Record<number, string> = {
  [60 * 60]: tk("1 hour"),
  [24 * 60 * 60]: tk("1 day"),
  [7 * 24 * 60 * 60]: tk("7 days"),
  0: tk("Until stopped"),
};

/** the expiries to choose from, the one set among them */
const expiriesWith = (secs: number) =>
  EXPIRIES.includes(secs) ? EXPIRIES : [...EXPIRIES, secs].sort(byLength);

const byLength = (a: number, b: number) =>
  (a === 0 ? Infinity : a) - (b === 0 ? Infinity : b);

/** `1 day`, or `36 hours` for one not in the list */
export function expiryLabel(secs: number, t: ReturnType<typeof useT>) {
  const label = EXPIRY_LABELS[secs];
  if (label) return t(label);
  return tn(
    "{count} hour",
    "{count} hours",
    Math.max(1, Math.round(secs / 3600)),
  );
}

/** When a share ends, as shown */
export const untilOf = (share: ShareInfo) =>
  share.expiresAt
    ? new Date(share.expiresAt * 1000).toLocaleString()
    : undefined;

/**
 * Books shared peer to peer: how (with their annotations? for how long?),
 * then their code, to give whom to get them. Closing the dialog does not
 * stop the share: it is in the list of the shares until it ends.
 */
export default function ShareDialog({
  books,
  onClose,
}: {
  books: ShareItem[];
  onClose: () => void;
}) {
  const t = useT();
  // the annotations files of the books, those there
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [withNotes, setWithNotes] = useState(false);
  const config = useShareConfig();
  // as set, until chosen here
  const [chosen, setExpiry] = useState<number | undefined>();
  const expiry = chosen ?? config.defaultExpiry;
  const [working, setWorking] = useState(false);
  const [share, setShare] = useState<ShareInfo | undefined>();
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all(
      books.map(async (b) => {
        const path = annotationsPathOf(b.path);
        const there = await invoke<boolean>("file_exist", {
          filePath: path,
        }).catch(() => false);
        return there ? ([b.path, path] as const) : undefined;
      }),
    ).then((found) => {
      if (live)
        setNotes(Object.fromEntries(found.filter((f) => f !== undefined)));
    });
    return () => {
      live = false;
    };
  }, [books]);

  const start = async () => {
    setWorking(true);
    setError("");
    try {
      const items = books.map((b) => ({
        ...b,
        annotations: withNotes ? notes[b.path] : undefined,
      }));
      setShare(await shareBooks(items, { expiresIn: expiry }));
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  };

  const stop = async () => {
    if (!share) return;
    await stopSharing(share.id).catch((e: unknown) => setError(String(e)));
    setStopped(true);
  };

  const noted = Object.keys(notes).length;
  const until = share ? untilOf(share) : undefined;

  return (
    <BaseModal
      title={tn("Share {count} book", "Share {count} books", books.length)}
      isOpen
      handleClose={onClose}
      panelClassName="max-w-lg"
    >
      <div className="flex flex-col gap-3 text-left text-sm">
        {error ? (
          <p role="alert" className="text-error">
            {t("The books cannot be shared: {error}", { error })}
          </p>
        ) : null}
        {!share ? (
          <>
            <ul className="list-disc ps-5 text-base-content/70">
              {books.map((b) => (
                <li key={b.path}>{b.title || b.path.split(/[\\/]/).pop()}</li>
              ))}
            </ul>
            {noted ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={withNotes}
                  onChange={(e) => setWithNotes(e.target.checked)}
                />
                {tn(
                  "Include the annotations ({count} book has some)",
                  "Include the annotations ({count} books have some)",
                  noted,
                )}
              </label>
            ) : null}
            <label className="flex items-center gap-2">
              <span>{t("Shared for")}</span>
              <select
                className="select select-sm"
                value={expiry}
                onChange={(e) => setExpiry(Number(e.target.value))}
              >
                {expiriesWith(expiry).map((secs) => (
                  <option key={secs} value={secs}>
                    {expiryLabel(secs, t)}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs text-base-content/60">
              {t(
                "Anyone with the code can get the books while it is valid, and sees the IP addresses of this device. Share only books you have the right to share. mdSilo must stay open on this device.",
              )}
            </p>
            <div className="flex items-center justify-end gap-2">
              {working ? (
                <span className="flex items-center gap-2 me-auto">
                  <Spinner /> {t("Getting the books ready…")}
                </span>
              ) : null}
              <button className="btn btn-sm btn-ghost" onClick={onClose}>
                {t("Cancel")}
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={working}
                onClick={() => void start()}
              >
                {t("Share")}
              </button>
            </div>
          </>
        ) : stopped ? (
          <>
            <p>{t("Sharing stopped: the code gets nothing any more.")}</p>
            <div className="flex justify-end">
              <button className="btn btn-sm btn-ghost" onClick={onClose}>
                {t("Close")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              {t(
                "Give this code to whom you share with. In mdSilo, they paste it in Receive books in the library.",
              )}
            </p>
            <ShareCode ticket={share.ticket} />
            <p className="text-xs text-base-content/60">
              {until
                ? t(
                    "Shared until {time}. You can stop it in Shared books in the library.",
                    { time: until },
                  )
                : t(
                    "Shared until stopped. You can stop it in Shared books in the library.",
                  )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                className="btn btn-sm btn-ghost text-error"
                onClick={() => void stop()}
              >
                {t("Stop sharing")}
              </button>
              <button className="btn btn-sm btn-ghost" onClick={onClose}>
                {t("Close")}
              </button>
            </div>
          </>
        )}
      </div>
    </BaseModal>
  );
}
