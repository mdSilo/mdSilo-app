import { useEffect, useState } from "react";
import { TbCheck, TbCopy } from "react-icons/tb";
import { useT } from "@/i18n";
import { qrOf, svgUrl } from "./api";

/** A share code: as a QR code and as text, to copy. */
export default function ShareCode({ ticket }: { ticket: string }) {
  const t = useT();
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);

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
    await navigator.clipboard.writeText(ticket);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-start">
      {qr ? (
        <img
          src={svgUrl(qr)}
          alt={t("QR code of the share code")}
          className="w-40 h-40 rounded shrink-0"
        />
      ) : null}
      <div className="flex flex-col flex-1 w-full gap-2">
        <textarea
          className="w-full h-28 font-mono text-xs break-all textarea textarea-sm"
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
