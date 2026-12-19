import { useCallback, useEffect, useState } from "react";
import { BaseModal } from "@/ui/BaseModal";
import { Spinner } from "@/ui/ui";
import { useT } from "@/i18n";
import { listShares, stopSharing, type ShareInfo } from "./api";
import ShareCode from "./ShareCode";
import { untilOf } from "./ShareDialog";

/** The books being shared by this device: their codes again, to stop them. */
export default function SharesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [shares, setShares] = useState<ShareInfo[] | undefined>();
  const [shown, setShown] = useState<string | undefined>();
  const [error, setError] = useState("");

  const load = useCallback(() => {
    listShares()
      .then(setShares)
      .catch((e: unknown) => setError(String(e)));
  }, []);
  useEffect(load, [load]);

  const stop = async (id: string) => {
    await stopSharing(id).catch((e: unknown) => setError(String(e)));
    load();
  };

  return (
    <BaseModal
      title={t("Shared books")}
      isOpen
      handleClose={onClose}
      panelClassName="max-w-lg"
    >
      <div className="flex flex-col gap-3 text-left text-sm">
        {error ? (
          <p role="alert" className="text-error">
            {error}
          </p>
        ) : null}
        {!shares ? (
          <Spinner className="mx-auto" />
        ) : shares.length === 0 ? (
          <p className="text-base-content/60">
            {t(
              "Nothing is shared. Select books in the library, then Share, to share them with another device.",
            )}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shares.map((share) => {
              const until = untilOf(share);
              return (
                <li key={share.id} className="p-2 rounded-md bg-base-200">
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">
                        {share.titles.join(", ")}
                      </p>
                      <p className="text-xs text-base-content/60">
                        {share.to
                          ? t("Sent to {name}", { name: share.to }) + " · "
                          : ""}
                        {until
                          ? t("Until {time}", { time: until })
                          : t("Until stopped")}
                        {share.maxDownloads
                          ? " · " +
                            (share.downloads >= share.maxDownloads
                              ? t("Got by {count} of {max} devices: used up", {
                                  count: share.downloads,
                                  max: share.maxDownloads,
                                })
                              : t("Got by {count} of {max} devices", {
                                  count: share.downloads,
                                  max: share.maxDownloads,
                                }))
                          : ""}
                      </p>
                    </div>
                    <button
                      className="btn btn-xs btn-ghost"
                      onClick={() =>
                        setShown(shown === share.id ? undefined : share.id)
                      }
                    >
                      {shown === share.id
                        ? t("Hide the code")
                        : t("Show the code")}
                    </button>
                    <button
                      className="btn btn-xs btn-ghost text-error"
                      onClick={() => void stop(share.id)}
                    >
                      {t("Stop sharing")}
                    </button>
                  </div>
                  {shown === share.id ? (
                    <div className="mt-2">
                      <ShareCode ticket={share.ticket} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex justify-end">
          <button className="btn btn-sm btn-ghost" onClick={onClose}>
            {t("Close")}
          </button>
        </div>
      </div>
    </BaseModal>
  );
}
