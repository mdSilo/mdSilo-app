import { useEffect, useRef, useState } from "react";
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

/** clicks this soon after an offer is shown are not taken: meant for the
 * one before, e.g. a double click */
const SETTLE_MS = 400;

/** an offer, and when it came: its time runs from then, not once shown */
type Queued = OfferEvent & { at: number };

/**
 * Books sent by another device (desktop, anywhere in the app): asked
 * whether to take them, or taken at once from one's own devices; then got
 * and imported as with a code.
 */
export default function OfferPrompt() {
  const t = useT();
  const initDir = useStore((state) => state.initDir);
  // the offers not answered yet, first first
  const [queue, setQueue] = useState<Queued[]>([]);
  const [always, setAlways] = useState(false);
  // the offer accepted, being got
  const [receiving, setReceiving] = useState<OfferEvent | undefined>();
  // accepted too late: told, not dropped silently
  const [expired, setExpired] = useState(false);
  // the offers answered: once each, e.g. a button clicked twice
  const answered = useRef(new Set<string>());

  useEffect(() => {
    const unlisten = onOffer((offer) =>
      setQueue((q) => [...q, { ...offer, at: Date.now() }]),
    );
    return () => {
      void unlisten.then((f) => f());
    };
  }, []);

  const offer = queue[0];
  // when the offer was shown, if it took the place of one just answered:
  // a click meant for that one not taken by it; the first shown, at once
  const shown = useRef(0);
  const following = useRef(false);
  useEffect(() => {
    shown.current = following.current ? Date.now() : 0;
    following.current = false;
  }, [offer?.id]);
  const settled = () => Date.now() - shown.current >= SETTLE_MS;
  /** this offer out of the queue, not the one after it */
  const drop = (id: string) => {
    following.current = true;
    setAlways(false);
    setQueue((q) => q.filter((o) => o.id !== id));
  };

  const answer = async (o: OfferEvent, accept: boolean) => {
    if (answered.current.has(o.id)) return;
    answered.current.add(o.id);
    drop(o.id);
    const ok = await answerOffer(o.id, accept).then(
      () => true,
      () => false,
    );
    if (ok && accept) setReceiving(o);
    else if (accept) setExpired(true);
  };

  // not answered in time: gone (the sender told so), counted from when it
  // came, however long it waited behind others
  useEffect(() => {
    if (!offer) return;
    const left = Math.max(0, offer.at + OFFER_WAIT_MS - Date.now());
    const timer = setTimeout(() => drop(offer.id), left);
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

  const added = (paths: string[], notes: number) => {
    // annotations alone too: beside their books, in reading/
    if (!initDir || (paths.length === 0 && notes === 0)) return;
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
  if (expired) {
    return (
      <BaseModal
        title={t("Books sent to you")}
        isOpen
        handleClose={() => setExpired(false)}
        panelClassName="max-w-lg"
      >
        <div className="flex flex-col gap-3 text-left text-sm">
          <p role="alert">
            {t(
              "The offer has expired: ask the sender to send the books again.",
            )}
          </p>
          <div className="flex justify-end">
            <button
              className="btn btn-sm btn-primary"
              onClick={() => setExpired(false)}
            >
              {t("Close")}
            </button>
          </div>
        </div>
      </BaseModal>
    );
  }
  if (!offer || offer.mine || !initDir) return null;
  const from = offer.fromName || shortId(offer.from);
  return (
    <BaseModal
      title={t("Books sent to you")}
      isOpen
      handleClose={() => settled() && void answer(offer, false)}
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
            onClick={() => settled() && void answer(offer, false)}
          >
            {t("Decline")}
          </button>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => settled() && void accept(offer)}
          >
            {t("Accept")}
          </button>
        </div>
      </div>
    </BaseModal>
  );
}
