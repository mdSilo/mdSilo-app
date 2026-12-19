import { useEffect, useRef, useState } from "react";
import { TbCopy, TbCheck } from "react-icons/tb";
import { BaseModal } from "@/ui/BaseModal";
import { Spinner } from "@/ui/ui";
import { tn, useT } from "@/i18n";
import { shareBooks, stopSharing, type ShareInfo, type ShareItem } from "./api";

/**
 * Books shared peer to peer: their code, to give whom to get them, shared
 * for a day unless stopped; closing the dialog does not stop the share.
 */
export default function ShareDialog({
  books,
  onClose,
}: {
  books: ShareItem[];
  onClose: () => void;
}) {
  const t = useT();
  const [share, setShare] = useState<ShareInfo | undefined>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [stopped, setStopped] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // once, not again in StrictMode
    if (started.current) return;
    started.current = true;
    shareBooks(books)
      .then(setShare)
      .catch((e: unknown) => setError(String(e)));
  }, [books]);

  const copy = async () => {
    if (!share) return;
    await navigator.clipboard.writeText(share.ticket);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const stop = async () => {
    if (!share) return;
    await stopSharing(share.id).catch((e: unknown) => setError(String(e)));
    setStopped(true);
  };

  const until = share?.expiresAt
    ? new Date(share.expiresAt * 1000).toLocaleString()
    : undefined;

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
        ) : !share ? (
          <div className="flex items-center gap-2">
            <Spinner />
            <span>{t("Getting the books ready…")}</span>
          </div>
        ) : stopped ? (
          <p>{t("Sharing stopped: the code gets nothing any more.")}</p>
        ) : (
          <>
            <p>
              {t(
                "Give this code to whom you share with. In mdSilo, they paste it in Receive books in the library.",
              )}
            </p>
            <textarea
              className="w-full h-24 font-mono text-xs break-all textarea textarea-sm"
              readOnly
              value={share.ticket}
              aria-label={t("Share code")}
              onFocus={(e) => e.currentTarget.select()}
            />
            <ul className="list-disc ps-5 text-base-content/70">
              {share.titles.map((title, i) => (
                <li key={i}>{title}</li>
              ))}
            </ul>
            <p className="text-xs text-base-content/60">
              {until
                ? t(
                    "Shared until {time}, while mdSilo is open on this device. Anyone with the code can get the books: share only books you have the right to share.",
                    { time: until },
                  )
                : t(
                    "Shared until stopped, while mdSilo is open on this device. Anyone with the code can get the books: share only books you have the right to share.",
                  )}
            </p>
          </>
        )}
        <div className="flex justify-end gap-2">
          {share && !stopped ? (
            <>
              <button
                className="btn btn-sm btn-ghost text-error"
                onClick={() => void stop()}
              >
                {t("Stop sharing")}
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => void copy()}
              >
                {copied ? <TbCheck size={16} /> : <TbCopy size={16} />}
                {copied ? t("Copied") : t("Copy the code")}
              </button>
            </>
          ) : null}
          <button className="btn btn-sm btn-ghost" onClick={onClose}>
            {t("Close")}
          </button>
        </div>
      </div>
    </BaseModal>
  );
}
