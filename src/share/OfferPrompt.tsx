import { useEffect, useState } from "react";
import { useStore } from "@/state/store";
import { BaseModal } from "@/ui/BaseModal";
import { tn, useT } from "@/i18n";
import { refreshLibrary } from "@/reader/library/library";
import { listDir } from "@/workspace/open";
import { joinPath } from "@/workspace/util";
import { READING_DIR } from "@/workspace/layout";
import {
  answerOffer,
  formatSize,
  onOffer,
  shortId,
  type OfferEvent,
} from "./api";
import { setMine } from "./config";
import ReceiveDialog from "./ReceiveDialog";

/** told when books sent were added, for the library to show them */
export const BOOKS_RECEIVED = "mdsilo:books-received";

/** an offer waits so long for an answer, as in src-tauri/src/p2p/offer.rs */
const OFFER_WAIT_MS = 120_000;

/**
 * Books sent by another device (desktop, anywhere in the app): asked
 * whether to take them, or taken at once from one's own devices; then got
 * and imported as with a code.
 */
export default function OfferPrompt() {
  const t = useT();
  const initDir = useStore((state) => state.initDir);
  // the offers not answered yet, first first
  const [queue, setQueue] = useState<OfferEvent[]>([]);
  const [always, setAlways] = useState(false);
  // the offer accepted, being got
  const [receiving, setReceiving] = useState<OfferEvent | undefined>();

  useEffect(() => {
    const unlisten = onOffer((offer) => setQueue((q) => [...q, offer]));
    return () => {
      void unlisten.then((f) => f());
    };
  }, []);

  const offer = queue[0];
  const next = () => {
    setAlways(false);
    setQueue((q) => q.slice(1));
  };

  const answer = async (o: OfferEvent, accept: boolean) => {
    next();
    const ok = await answerOffer(o.id, accept).then(
      () => true,
      () => false,
    );
    if (ok && accept) setReceiving(o);
  };

  // not answered in time: gone (the sender told so)
  useEffect(() => {
    if (!offer) return;
    const timer = setTimeout(() => {
      setAlways(false);
      setQueue((q) => q.filter((o) => o.id !== offer.id));
    }, OFFER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [offer]);

  // no workspace to put books in: declined; one's own devices: accepted
  useEffect(() => {
    if (!offer || receiving) return;
    if (!initDir) void answer(offer, false);
    else if (offer.mine) void answer(offer, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer, receiving, initDir]);

  const accept = async (o: OfferEvent) => {
    if (always) {
      await setMine({ id: o.from, name: o.fromName ?? "" }, true).catch(
        () => undefined,
      );
    }
    await answer(o, true);
  };

  const added = (paths: string[]) => {
    if (!initDir || paths.length === 0) return;
    void listDir(joinPath(initDir, READING_DIR), false);
    void refreshLibrary(initDir).then(() =>
      window.dispatchEvent(new CustomEvent(BOOKS_RECEIVED, { detail: paths })),
    );
  };

  if (receiving && initDir) {
    return (
      <ReceiveDialog
        ws={initDir}
        initialCode={receiving.ticket}
        auto
        onClose={() => setReceiving(undefined)}
        onAdded={added}
      />
    );
  }
  if (!offer || offer.mine || !initDir) return null;
  const from = offer.fromName || shortId(offer.from);
  return (
    <BaseModal
      title={t("Books sent to you")}
      isOpen
      handleClose={() => void answer(offer, false)}
      panelClassName="max-w-lg"
    >
      <div className="flex flex-col gap-3 text-left text-sm">
        <p>
          {tn(
            "{name} wants to send you {count} book ({size}).",
            "{name} wants to send you {count} books ({size}).",
            offer.titles.length,
            { name: from, size: formatSize(offer.size) },
          )}
        </p>
        <ul className="list-disc ps-5 text-base-content/70">
          {offer.titles.map((title, i) => (
            <li key={i}>{title}</li>
          ))}
        </ul>
        <p className="text-xs text-base-content/60">
          {t("Device {id}", { id: shortId(offer.from) })}
        </p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={always}
            onChange={(e) => setAlways(e.target.checked)}
          />
          {t("This is my device: take its books without asking")}
        </label>
        <div className="flex justify-end gap-2">
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => void answer(offer, false)}
          >
            {t("Decline")}
          </button>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => void accept(offer)}
          >
            {t("Accept")}
          </button>
        </div>
      </div>
    </BaseModal>
  );
}
