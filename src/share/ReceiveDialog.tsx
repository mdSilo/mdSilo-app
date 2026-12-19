import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BaseModal } from "@/ui/BaseModal";
import { Spinner } from "@/ui/ui";
import { tk, tn, useT } from "@/i18n";
import {
  bookIdOf,
  importBookFile,
  readLibrary,
} from "@/reader/library/library";
import {
  cancelReceive,
  clearReceived,
  formatSize,
  onProgress,
  previewShare,
  receiveShare,
  RELAY_STOP,
  shortId,
  ticketIn,
  type PathKind,
  type Preview,
} from "./api";
import { relayLimitOf, useShareConfig } from "./config";
import {
  annotationsTargetOf,
  asksRelay,
  relayOkOf,
  splitReceived,
  totalOf,
} from "./receive";

type Step =
  | { step: "code" }
  | { step: "asking" }
  /** `relay`: asked before getting it through a relay */
  | { step: "preview"; preview: Preview; relay: boolean }
  | { step: "receiving"; preview: Preview; done: number; path: PathKind }
  | { step: "done"; added: number; notes: number; failed: string[] };

const PATH_LABELS: Record<PathKind, string> = {
  lan: tk("In the local network"),
  direct: tk("Directly"),
  relay: tk("Through a relay server"),
  unknown: tk("Connected"),
};

const exists = (filePath: string) =>
  invoke<boolean>("file_exist", { filePath }).catch(() => false);

/**
 * Books shared by another device got with their code: what they are asked
 * first, then got if wanted, then imported into the library, their
 * annotations beside them.
 */
export default function ReceiveDialog({
  ws,
  onClose,
  onAdded,
  initialCode,
  auto = false,
}: {
  ws: string;
  onClose: () => void;
  /** the books added, in the workspace */
  onAdded: (paths: string[]) => void;
  /** a code got otherwise, e.g. of books sent: previewed at once */
  initialCode?: string;
  /** received once previewed, if no relay is to be asked about */
  auto?: boolean;
}) {
  const t = useT();
  const limit = relayLimitOf(useShareConfig());
  const [code, setCode] = useState(initialCode ?? "");
  const [state, setState] = useState<Step>({ step: "code" });
  const [error, setError] = useState("");
  // the books of the share already in the library, by name
  const [inLibrary, setInLibrary] = useState<Set<string>>(() => new Set());
  // the share previewed or being received, cancelled if the dialog closes
  const current = useRef<string | undefined>(undefined);

  useEffect(() => {
    const unlisten = onProgress(({ id, done, path }) =>
      setState((s) =>
        s.step === "receiving" && s.preview.id === id
          ? { ...s, done, path }
          : s,
      ),
    );
    return () => {
      void unlisten.then((f) => f());
      if (current.current) void cancelReceive(current.current);
    };
  }, []);

  const ask = async (text = code) => {
    const ticket = ticketIn(text);
    if (!ticket) {
      setError(t("This is not a share code of mdSilo."));
      return;
    }
    setError("");
    setState({ step: "asking" });
    try {
      const preview = await previewShare(ticket);
      current.current = preview.id;
      const lib = await readLibrary(ws).catch(() => undefined);
      setInLibrary(
        new Set(
          preview.manifest.items
            .filter((i) => lib && i.bookHash && bookIdOf(lib, i.bookHash))
            .map((i) => i.name),
        ),
      );
      const relay = asksRelay(preview.path, totalOf(preview), limit);
      if (auto && !relay) {
        await receive(preview, relayOkOf(totalOf(preview), limit));
        return;
      }
      setState({ step: "preview", preview, relay });
    } catch (e) {
      setError(String(e));
      setState({ step: "code" });
    }
  };

  const receive = async (preview: Preview, relayOk: boolean) => {
    setError("");
    setState({ step: "receiving", preview, done: 0, path: preview.path });
    try {
      const received = await receiveShare(preview.id, relayOk);
      const { books, annotations } = splitReceived(received);
      const added: string[] = [];
      const failed: string[] = [];
      // the books in the workspace, by the name received
      const placed = new Map<string, string>();
      for (const file of books) {
        const path = await importBookFile(ws, file.path);
        if (path) {
          added.push(path);
          placed.set(file.name, path);
        } else failed.push(file.name);
      }
      const from = preview.manifest.from.name || shortId(preview.peer);
      let notes = 0;
      for (const file of annotations) {
        const book = file.forName ? placed.get(file.forName) : undefined;
        const target = book
          ? await annotationsTargetOf(book, from, exists)
          : undefined;
        const copied =
          target &&
          (await invoke<boolean>("copy_file", {
            srcPath: file.path,
            toPath: target,
          }).catch(() => false));
        if (copied) notes += 1;
        else failed.push(file.name);
      }
      current.current = undefined;
      await clearReceived(preview.id);
      onAdded(added);
      setState({ step: "done", added: added.length, notes, failed });
    } catch (e) {
      if (String(e) === RELAY_STOP) {
        // fell back to a relay: asked, the share still there
        setState({ step: "preview", preview, relay: true });
        return;
      }
      current.current = undefined;
      setError(String(e));
      setState({ step: "code" });
    }
  };

  // a code given: previewed once, at the start
  const started = useRef(false);
  useEffect(() => {
    if (initialCode && !started.current) {
      started.current = true;
      void ask(initialCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
              {t(
                PATH_LABELS[
                  state.step === "receiving" ? state.path : state.preview.path
                ],
              )}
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
                      {inLibrary.has(item.name) ? (
                        <span className="ms-2 badge badge-sm badge-ghost">
                          {t("In your library")}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-base-content/60">
                      {item.format?.toUpperCase()} {formatSize(item.size)}
                    </span>
                  </li>
                ))}
            </ul>
            {state.preview.manifest.items.some(
              (i) => i.kind === "annotations",
            ) ? (
              <p className="text-base-content/70">
                {t(
                  "With annotations: put beside their book, never over yours.",
                )}
              </p>
            ) : null}
            {state.step === "preview" && state.relay ? (
              <p role="status" className="p-2 rounded-md bg-warning/15">
                {t(
                  "The sender cannot be reached directly: the {size} would go through a relay server. Try it on the same local network, or receive anyway.",
                  { size: formatSize(totalOf(state.preview)) },
                )}
              </p>
            ) : null}
            {state.step === "receiving" ? (
              <div className="flex flex-col gap-1">
                <progress
                  className="w-full progress progress-primary"
                  value={state.done}
                  max={Math.max(totalOf(state.preview), 1)}
                />
                <span className="text-xs text-base-content/60">
                  {formatSize(state.done)} /{" "}
                  {formatSize(totalOf(state.preview))}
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
                onClick={() =>
                  state.step === "preview" &&
                  void receive(
                    state.preview,
                    state.relay || relayOkOf(totalOf(state.preview), limit),
                  )
                }
              >
                {state.step === "preview" && state.relay
                  ? t("Receive anyway")
                  : t("Receive")}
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
              {state.notes
                ? ` ${tn(
                    "Annotations of {count} book received.",
                    "Annotations of {count} books received.",
                    state.notes,
                  )}`
                : ""}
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
