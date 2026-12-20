import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BaseModal } from "@/ui/BaseModal";
import { Spinner } from "@/ui/ui";
import { tk, tn, useT } from "@/i18n";
import { annotationsPathOf } from "@/reader/annotations/annotations";
import {
  cancelSending,
  EXPIRIES,
  sendBooks,
  shareBooks,
  stopSharing,
  type ShareInfo,
  type ShareItem,
} from "./api";
import { useShareConfig, type Device } from "./config";
import DevicePicker, { deviceName } from "./DevicePicker";
import ShareCode from "./ShareCode";
import { downloadId } from "./circles";

const EXPIRY_LABELS: Record<number, string> = {
  [60 * 60]: tk("1 hour"),
  [24 * 60 * 60]: tk("1 day"),
  [7 * 24 * 60 * 60]: tk("7 days"),
  0: tk("Until stopped"),
};

/** why a device did not take the books */
const DECLINED: Record<string, string> = {
  declined: tk("{name} declined the books."),
  off: tk(
    "{name} does not receive books sent: it can turn it on in Settings > Sharing.",
  ),
  busy: tk("{name} has too many offers waiting. Try again later."),
  timeout: tk("{name} did not answer in time."),
};

/** how many devices may get a share; 0: any who has the code */
const DOWNLOAD_LIMITS = [0, 1, 2, 3, 5, 10];

export const downloadsLabel = (n: number, t: ReturnType<typeof useT>) =>
  n
    ? tn("{count} device at most", "{count} devices at most", n)
    : t("Anyone with the code");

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
  // by a code, or sent to a device
  const [mode, setMode] = useState<"code" | "device">("code");
  const [sending, setSending] = useState<Device | undefined>();
  const [sent, setSent] = useState<
    { device: Device; accepted: boolean; reason?: string | null } | undefined
  >();
  // the annotations files of the books, those there
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [withNotes, setWithNotes] = useState(false);
  const config = useShareConfig();
  // as set, until chosen here
  const [chosen, setExpiry] = useState<number | undefined>();
  const expiry = chosen ?? config.defaultExpiry;
  // got by at most so many devices; 0: any
  const [maxDownloads, setMaxDownloads] = useState(0);
  const [working, setWorking] = useState(false);
  const [share, setShare] = useState<ShareInfo | undefined>();
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState(false);
  // books being sent, waiting for the device: their id, to cancel
  const sendingId = useRef<string | undefined>(undefined);

  /** closed: books being sent not offered any more, their share stopped */
  const close = () => {
    if (sendingId.current)
      void cancelSending(sendingId.current).catch(() => {});
    sendingId.current = undefined;
    onClose();
  };
  useEffect(
    () => () => {
      if (sendingId.current)
        void cancelSending(sendingId.current).catch(() => {});
    },
    [],
  );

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

  const items = () =>
    books.map((b) => ({
      ...b,
      annotations: withNotes ? notes[b.path] : undefined,
    }));

  const send = async (device: Device) => {
    setSending(device);
    setError("");
    try {
      const id = downloadId();
      sendingId.current = id;
      const res = await sendBooks(items(), device.id, deviceName(device), id);
      setSent({ device, ...res });
    } catch (e) {
      setError(String(e));
    } finally {
      sendingId.current = undefined;
      setSending(undefined);
    }
  };

  const start = async () => {
    setWorking(true);
    setError("");
    try {
      setShare(
        await shareBooks(items(), {
          expiresIn: expiry,
          maxDownloads: maxDownloads || undefined,
        }),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  };

  const stop = async () => {
    if (!share) return;
    // stopped only once it is: else the code still works, and says so
    try {
      await stopSharing(share.id);
      setStopped(true);
    } catch (e) {
      setError(String(e));
    }
  };

  const noted = Object.keys(notes).length;
  const until = share ? untilOf(share) : undefined;

  return (
    <BaseModal
      title={tn("Share {count} book", "Share {count} books", books.length)}
      isOpen
      handleClose={close}
      panelClassName="max-w-lg"
    >
      <div className="flex flex-col gap-3 text-left text-sm">
        {error ? (
          <p role="alert" className="text-error">
            {t("The books cannot be shared: {error}", { error })}
          </p>
        ) : null}
        {sent ? (
          <>
            <p role="status">
              {sent.accepted
                ? t("{name} accepted: the books are on their way.", {
                    name: deviceName(sent.device),
                  })
                : t(
                    DECLINED[sent.reason ?? ""] ??
                      tk("{name} did not take the books."),
                    { name: deviceName(sent.device) },
                  )}
            </p>
            {sent.accepted ? (
              <p className="text-xs text-base-content/60">
                {t(
                  "They stay shared for an hour, for it to get them; keep mdSilo open meanwhile.",
                )}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              {!sent.accepted ? (
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => setSent(undefined)}
                >
                  {t("Back")}
                </button>
              ) : null}
              <button className="btn btn-sm btn-ghost" onClick={close}>
                {t("Close")}
              </button>
            </div>
          </>
        ) : !share ? (
          <>
            <div role="tablist" className="tabs tabs-box tabs-sm">
              <button
                role="tab"
                className={`tab ${mode === "code" ? "tab-active" : ""}`}
                aria-selected={mode === "code"}
                disabled={!!sending || working}
                onClick={() => setMode("code")}
              >
                {t("Share code")}
              </button>
              <button
                role="tab"
                className={`tab ${mode === "device" ? "tab-active" : ""}`}
                aria-selected={mode === "device"}
                disabled={!!sending || working}
                onClick={() => setMode("device")}
              >
                {t("Send to a device")}
              </button>
            </div>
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
            {mode === "device" ? (
              <>
                {sending ? (
                  <div className="flex items-center gap-2" role="status">
                    <Spinner />
                    {t("Waiting for {name} to accept…", {
                      name: deviceName(sending),
                    })}
                  </div>
                ) : null}
                <DevicePicker
                  disabled={sending !== undefined}
                  onPick={(d) => void send(d)}
                />
                <p className="text-xs text-base-content/60">
                  {t(
                    "The device is asked first, unless this one is among its devices. Share only books you have the right to share.",
                  )}
                </p>
                <div className="flex justify-end">
                  <button className="btn btn-sm btn-ghost" onClick={close}>
                    {t("Cancel")}
                  </button>
                </div>
              </>
            ) : (
              <>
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
                <label className="flex items-center gap-2">
                  <span>{t("Got by")}</span>
                  <select
                    className="select select-sm"
                    value={maxDownloads}
                    aria-label={t("Got by")}
                    onChange={(e) => setMaxDownloads(Number(e.target.value))}
                  >
                    {DOWNLOAD_LIMITS.map((n) => (
                      <option key={n} value={n}>
                        {downloadsLabel(n, t)}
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
                  <button className="btn btn-sm btn-ghost" onClick={close}>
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
            )}
          </>
        ) : stopped ? (
          <>
            <p>{t("Sharing stopped: the code gets nothing any more.")}</p>
            <div className="flex justify-end">
              <button className="btn btn-sm btn-ghost" onClick={close}>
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
              <button className="btn btn-sm btn-ghost" onClick={close}>
                {t("Close")}
              </button>
            </div>
          </>
        )}
      </div>
    </BaseModal>
  );
}
