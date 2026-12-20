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
import { joinPath } from "@/workspace/util";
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
import { loadShareConfig, relayLimitOf, useShareConfig } from "./config";
import {
  annotationsTargetOf,
  asksRelay,
  chosenOf,
  itemsToGet,
  relayOkOf,
  sizeOf,
  splitReceived,
} from "./receive";

type Step =
  | { step: "code" }
  | { step: "asking" }
  /** `relay`: fell back to a relay, asked before going on */
  | { step: "preview"; preview: Preview; relay: boolean }
  | {
      step: "receiving";
      preview: Preview;
      done: number;
      total: number;
      path: PathKind;
    }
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
  /** the books added, in the workspace; how many got annotations */
  onAdded: (paths: string[], notes: number) => void;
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
  // the books of the share already in the library: by name, their path
  const [inLibrary, setInLibrary] = useState<Map<string, string>>(
    () => new Map(),
  );
  // the books of the share to get, by name
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  // the share previewed or being received, cancelled if the dialog closes
  const current = useRef<string | undefined>(undefined);
  // the dialog still open: a preview come after it closed is forgotten
  const open = useRef(true);

  useEffect(() => {
    open.current = true;
    const unlisten = onProgress(({ id, done, path }) =>
      setState((s) =>
        s.step === "receiving" && s.preview.id === id
          ? { ...s, done, path }
          : s,
      ),
    );
    return () => {
      open.current = false;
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
      if (!open.current) {
        // closed while asking: the preview not kept, the node let stop
        void cancelReceive(preview.id);
        return;
      }
      current.current = preview.id;
      const lib = await readLibrary(ws).catch(() => undefined);
      const here = new Map<string, string>();
      for (const item of preview.manifest.items) {
        const id = lib && item.bookHash && bookIdOf(lib, item.bookHash);
        const file = id ? lib.books[id]?.file : undefined;
        // the library syncs to every device, its books may not: here only
        // if its file is on this one
        const path = file ? joinPath(ws, file) : undefined;
        if (path && (await exists(path))) here.set(item.name, path);
      }
      setInLibrary(here);
      const picked = chosenOf(preview, here);
      setChosen(picked);
      const items = itemsToGet(preview, picked, here);
      const size = sizeOf(preview, items);
      // taken without asking: the relay limit as set, not the default
      const most = auto
        ? await loadShareConfig()
            .then((info) => relayLimitOf(info.config))
            .catch(() => limit)
        : limit;
      if (!open.current) return;
      if (auto && items.length && !asksRelay(preview.path, size, most)) {
        await receive(preview, relayOkOf(size, most), items, here);
        return;
      }
      setState({ step: "preview", preview, relay: false });
    } catch (e) {
      setError(String(e));
      setState({ step: "code" });
    }
  };

  const receive = async (
    preview: Preview,
    relayOk: boolean,
    items: string[],
    here = inLibrary,
  ) => {
    setError("");
    const total = sizeOf(preview, items);
    setState({
      step: "receiving",
      preview,
      done: 0,
      total,
      path: preview.path,
    });
    try {
      const received = await receiveShare(preview.id, relayOk, items);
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
        // beside their book got, or the reader's copy of it
        const book = file.forName
          ? placed.get(file.forName)
          : file.book
            ? here.get(file.book)
            : undefined;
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
      onAdded(added, notes);
      setState({ step: "done", added: added.length, notes, failed });
    } catch (e) {
      if (String(e) === RELAY_STOP) {
        // fell back to a relay: asked, the share still there
        setState({ step: "preview", preview, relay: true });
        return;
      }
      current.current = undefined;
      // what came, not imported: not left in the inbox
      void clearReceived(preview.id).catch(() => undefined);
      setError(String(e));
      setState({ step: "code" });
    }
  };

  // what the preview would get, and whether to ask before a relay
  const items =
    state.step === "preview" || state.step === "receiving"
      ? itemsToGet(state.preview, chosen, inLibrary)
      : [];
  const size =
    state.step === "preview" || state.step === "receiving"
      ? sizeOf(state.preview, items)
      : 0;
  const asking =
    state.step === "preview" &&
    (state.relay || asksRelay(state.preview.path, size, limit));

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
                  <li key={item.name} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-xs"
                      aria-label={t("Receive {name}", {
                        name: item.title || item.name,
                      })}
                      checked={chosen.has(item.name)}
                      disabled={state.step === "receiving"}
                      onChange={(e) => {
                        const next = new Set(chosen);
                        if (e.target.checked) next.add(item.name);
                        else next.delete(item.name);
                        setChosen(next);
                      }}
                    />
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
                      {!chosen.has(item.name) &&
                      inLibrary.has(item.name) &&
                      state.preview.manifest.items.some(
                        (i) => i.kind === "annotations" && i.for === item.name,
                      ) ? (
                        <span className="ms-2 badge badge-sm badge-ghost">
                          {t("Its annotations only")}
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
            {asking ? (
              <p role="status" className="p-2 rounded-md bg-warning/15">
                {t(
                  "The sender cannot be reached directly: the {size} would go through a relay server. Try it on the same local network, or receive anyway.",
                  { size: formatSize(size) },
                )}
              </p>
            ) : null}
            {state.step === "receiving" ? (
              <div className="flex flex-col gap-1">
                <progress
                  className="w-full progress progress-primary"
                  value={state.done}
                  max={Math.max(state.total, 1)}
                />
                <span className="text-xs text-base-content/60">
                  {formatSize(state.done)} / {formatSize(state.total)}
                </span>
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <button className="btn btn-sm btn-ghost" onClick={onClose}>
                {t("Cancel")}
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={state.step === "receiving" || !items.length}
                onClick={() =>
                  state.step === "preview" &&
                  void receive(
                    state.preview,
                    asking || relayOkOf(size, limit),
                    items,
                  )
                }
              >
                {asking ? t("Receive anyway") : t("Receive")}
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
