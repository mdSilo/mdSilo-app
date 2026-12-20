import { useEffect, useRef, useState } from "react";
import { TbCheck, TbCopy } from "react-icons/tb";
import { useT } from "@/i18n";
import { qrOf, svgUrl } from "./api";

/** A share code: as a QR code and as text, to copy. */
export default function ShareCode({ ticket }: { ticket: string }) {
  const t = useT();
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  // the QR code shown big: a long code is dense, scanned better so
  const [big, setBig] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    let live = true;
    qrOf(ticket)
      .then((svg) => live && setQr(svg))
      .catch(() => live && setQr(""));
    return () => {
      live = false;
    };
  }, [ticket]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ticket);
    } catch {
      // no clipboard here: the code selected, to copy by hand
      text.current?.focus();
      text.current?.select();
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-start">
      {qr ? (
        <button
          type="button"
          className="shrink-0 cursor-zoom-in"
          aria-pressed={big}
          title={t("Bigger QR code")}
          onClick={() => setBig((b) => !b)}
        >
          <img
            src={svgUrl(qr)}
            alt={t("QR code of the share code")}
            className={`rounded ${big ? "w-80 h-80" : "w-52 h-52"}`}
          />
        </button>
      ) : null}
      <div className="flex flex-col flex-1 w-full gap-2">
        <textarea
          className="w-full h-28 font-mono text-xs break-all textarea textarea-sm"
          ref={text}
          readOnly
          value={ticket}
          aria-label={t("Share code")}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          className="self-end btn btn-sm btn-primary"
          onClick={() => void copy()}
        >
          {copied ? <TbCheck size={16} /> : <TbCopy size={16} />}
          {copied ? t("Copied") : t("Copy the code")}
        </button>
      </div>
    </div>
  );
}
