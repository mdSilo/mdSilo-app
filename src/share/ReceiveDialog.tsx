import { useEffect, useRef, useState } from "react";
import { BaseModal } from "@/ui/BaseModal";
import { Spinner } from "@/ui/ui";
import { tk, tn, useT } from "@/i18n";
import { importBookFile } from "@/reader/library/library";
import {
  cancelReceive,
  clearReceived,
  formatSize,
  onProgress,
  previewShare,
  receiveShare,
  shortId,
  ticketIn,
  type PathKind,
  type Preview,
} from "./api";

type Step =
  | { step: "code" }
  | { step: "asking" }
  | { step: "preview"; preview: Preview }
  | { step: "receiving"; preview: Preview; done: number }
  | { step: "done"; added: number; failed: string[] };

const PATH_LABELS: Record<PathKind, string> = {
  lan: tk("In the local network"),
  direct: tk("Directly"),
  relay: tk("Through a relay server"),
  unknown: tk("Connected"),
};

/**
 * Books shared by another device got with their code: what they are asked
 * first, then got if wanted, then imported into the library.
 */
export default function ReceiveDialog({
  ws,
  onClose,
  onAdded,
}: {
  ws: string;
  onClose: () => void;
  /** the books added, in the workspace */
  onAdded: (paths: string[]) => void;
}) {
  const t = useT();
  const [code, setCode] = useState("");
  const [state, setState] = useState<Step>({ step: "code" });
  const [error, setError] = useState("");
  // the share previewed or being received, cancelled if the dialog closes
  const current = useRef<string | undefined>(undefined);

  useEffect(() => {
    const unlisten = onProgress(({ id, done }) =>
      setState((s) =>
        s.step === "receiving" && s.preview.id === id ? { ...s, done } : s,
      ),
    );
    return () => {
      void unlisten.then((f) => f());
      if (current.current) void cancelReceive(current.current);
    };
  }, []);

  const ask = async () => {
    const ticket = ticketIn(code);
    if (!ticket) {
      setError(t("This is not a share code of mdSilo."));
      return;
    }
    setError("");
    setState({ step: "asking" });
    try {
      const preview = await previewShare(ticket);
      current.current = preview.id;
      setState({ step: "preview", preview });
    } catch (e) {
      setError(String(e));
      setState({ step: "code" });
    }
  };

  const receive = async (preview: Preview) => {
    setState({ step: "receiving", preview, done: 0 });
    try {
      const received = await receiveShare(preview.id);
      const added: string[] = [];
      const failed: string[] = [];
      for (const file of received) {
        const path = await importBookFile(ws, file.path);
        if (path) added.push(path);
        else failed.push(file.name);
      }
      current.current = undefined;
      await clearReceived(preview.id);
      onAdded(added);
      setState({ step: "done", added: added.length, failed });
    } catch (e) {
      current.current = undefined;
      setError(String(e));
      setState({ step: "code" });
    }
  };

  const total = (preview: Preview) =>
    preview.manifest.items.reduce((sum, i) => sum + i.size, 0);

  return (
    <BaseModal
      title={t("Receive books")}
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
        {state.step === "code" || state.step === "asking" ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <label className="flex flex-col gap-1">
              <span>{t("The share code you were given")}</span>
              <textarea
                className="w-full h-24 font-mono text-xs textarea textarea-sm"
                value={code}
                placeholder="mdsilo:blob…"
                aria-label={t("Share code")}
                spellCheck={false}
                autoFocus
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              {state.step === "asking" ? (
                <span className="flex items-center gap-2 me-auto text-base-content/70">
                  <Spinner /> {t("Asking the sender…")}
                </span>
              ) : null}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onClose}
              >
                {t("Cancel")}
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={!code.trim() || state.step === "asking"}
              >
                {t("Next")}
              </button>
            </div>
          </form>
        ) : state.step === "preview" || state.step === "receiving" ? (
          <>
            <p>
              {state.preview.manifest.from.name
                ? t("From {name} ({id})", {
                    name: state.preview.manifest.from.name,
                    id: shortId(state.preview.peer),
                  })
                : t("From {id}", { id: shortId(state.preview.peer) })}
              {" · "}
              {t(PATH_LABELS[state.preview.path])}
            </p>
            <ul className="flex flex-col gap-1">
              {state.preview.manifest.items
                .filter((i) => i.kind === "book")
                .map((item) => (
                  <li key={item.name} className="flex gap-2">
                    <span className="flex-1 truncate">
                      <span className="font-medium">
                        {item.title || item.name}
                      </span>
                      {item.authors?.length ? (
                        <span className="text-base-content/60">
                          {" · "}
                          {item.authors.join(", ")}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-base-content/60">
                      {item.format?.toUpperCase()} {formatSize(item.size)}
                    </span>
                  </li>
                ))}
            </ul>
            {state.step === "receiving" ? (
              <div className="flex flex-col gap-1">
                <progress
                  className="w-full progress progress-primary"
                  value={state.done}
                  max={Math.max(total(state.preview), 1)}
                />
                <span className="text-xs text-base-content/60">
                  {formatSize(state.done)} / {formatSize(total(state.preview))}
                </span>
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <button className="btn btn-sm btn-ghost" onClick={onClose}>
                {t("Cancel")}
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={state.step === "receiving"}
                onClick={() => void receive(state.preview)}
              >
                {t("Receive")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              {state.added
                ? tn(
                    "{count} book added to the library.",
                    "{count} books added to the library.",
                    state.added,
                  )
                : t("No book added.")}
            </p>
            {state.failed.length ? (
              <p className="text-warning">
                {t("Could not add: {names}", {
                  names: state.failed.join(", "),
                })}
              </p>
            ) : null}
            <div className="flex justify-end">
              <button className="btn btn-sm btn-primary" onClick={onClose}>
                {t("Done")}
              </button>
            </div>
          </>
        )}
      </div>
    </BaseModal>
  );
}
