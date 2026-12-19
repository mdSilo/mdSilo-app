import { useCallback, useEffect, useRef, useState } from "react";
import { BaseModal } from "@/ui/BaseModal";
import { ConfirmModal } from "@/ui/Dialogs";
import { Spinner } from "@/ui/ui";
import { tn, useT } from "@/i18n";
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
  RELAY_STOP,
} from "./api";
import {
  createCircle,
  downloadFromCircle,
  downloadId,
  holdersOf,
  inviteIn,
  inviteToCircle,
  joinCircle,
  leaveCircle,
  listCircles,
  onCircles,
  searchCircles,
  syncCircles,
  unpublishInCircle,
  type CircleBook,
  type CircleInfo,
} from "./circles";
import { relayLimitOf, useShareConfig } from "./config";
import ShareCode from "./ShareCode";

type Form = "none" | "create" | "join" | "invite";

/** a download going on, or done, by book (circle + hash) */
type Got =
  | { state: "getting"; id: string; done: number }
  /** fell back to a relay, too big: asked */
  | { state: "relay" }
  | { state: "done"; path: string }
  | { state: "failed"; error: string };

const keyOf = (b: CircleBook) => `${b.circle}/${b.hash}`;

/**
 * Circles: the books the members of one's circles share, searched here
 * (the words go to nobody) and got from their holders; making, joining,
 * inviting to and leaving circles.
 */
export default function CirclesDialog({
  ws,
  onClose,
  onAdded,
}: {
  ws: string;
  onClose: () => void;
  onAdded: (paths: string[]) => void;
}) {
  const t = useT();
  const limit = relayLimitOf(useShareConfig());
  const [circles, setCircles] = useState<CircleInfo[] | undefined>();
  const [circle, setCircle] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CircleBook[]>([]);
  const [inLibrary, setInLibrary] = useState<Set<string>>(() => new Set());
  const [form, setForm] = useState<Form>("none");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState<Record<string, Got>>({});
  const [leaving, setLeaving] = useState(false);
  // the downloads going on, cancelled if the dialog closes
  const downloads = useRef(new Set<string>());

  const selected = circles?.find((c) => c.id === circle);

  const refresh = useCallback(async () => {
    const list = await listCircles().catch((e: unknown) => {
      setError(String(e));
      return [] as CircleInfo[];
    });
    setCircles(list);
    if (circle && !list.some((c) => c.id === circle)) setCircle("");
  }, [circle]);

  const search = useCallback(async () => {
    const found = await searchCircles(query, circle).catch((e: unknown) => {
      setError(String(e));
      return [] as CircleBook[];
    });
    setResults(found);
    const lib = await readLibrary(ws).catch(() => undefined);
    setInLibrary(
      new Set(
        found
          .filter((b) => lib && b.bookHash && bookIdOf(lib, b.bookHash))
          .map(keyOf),
      ),
    );
  }, [query, circle, ws]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = setTimeout(() => void search(), 200);
    return () => clearTimeout(timer);
  }, [search]);

  // catalogs synced: the list and the results anew
  useEffect(() => {
    const unlisten = onCircles(() => {
      void refresh();
      void search();
    });
    return () => {
      void unlisten.then((f) => f());
    };
  }, [refresh, search]);

  useEffect(() => {
    const unlisten = onProgress(({ id, done }) =>
      setGot((all) => {
        const key = Object.keys(all).find((k) => {
          const g = all[k];
          return g.state === "getting" && g.id === id;
        });
        return key ? { ...all, [key]: { state: "getting", id, done } } : all;
      }),
    );
    const live = downloads.current;
    return () => {
      void unlisten.then((f) => f());
      live.forEach((id) => void cancelReceive(id));
    };
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const download = async (book: CircleBook, relayOk: boolean) => {
    const key = keyOf(book);
    const id = downloadId();
    downloads.current.add(id);
    setGot((all) => ({ ...all, [key]: { state: "getting", id, done: 0 } }));
    try {
      const received = await downloadFromCircle(
        id,
        book.circle,
        book.hash,
        relayOk || book.size <= limit,
      );
      const added: string[] = [];
      for (const file of received) {
        const path = await importBookFile(ws, file.path);
        if (path) added.push(path);
      }
      await clearReceived(id);
      onAdded(added);
      setGot((all) => ({
        ...all,
        [key]: added[0]
          ? { state: "done", path: added[0] }
          : { state: "failed", error: t("Not added to the library") },
      }));
    } catch (e) {
      setGot((all) => ({
        ...all,
        [key]:
          String(e) === RELAY_STOP
            ? { state: "relay" }
            : { state: "failed", error: String(e) },
      }));
    } finally {
      downloads.current.delete(id);
    }
  };

  return (
    <BaseModal
      title={t("Circles")}
      isOpen
      handleClose={onClose}
      panelClassName="max-w-3xl"
    >
      <div className="flex flex-col gap-3 text-left text-sm">
        {error ? (
          <p role="alert" className="text-error">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <select
            className="select select-sm"
            aria-label={t("Circle")}
            value={circle}
            onChange={(e) => {
              setCircle(e.target.value);
              setForm("none");
            }}
          >
            <option value="">{t("All circles")}</option>
            {(circles ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => setForm(form === "create" ? "none" : "create")}
          >
            {t("New circle")}
          </button>
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => setForm(form === "join" ? "none" : "join")}
          >
            {t("Join a circle")}
          </button>
          {circles?.length ? (
            <button
              className="btn btn-sm btn-ghost ms-auto"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await syncCircles(circle);
                  await refresh();
                  await search();
                })
              }
            >
              {busy ? <Spinner /> : null}
              {t("Sync now")}
            </button>
          ) : null}
        </div>

        {form === "create" ? (
          <CreateForm
            onCreate={(name, description) =>
              run(async () => {
                const made = await createCircle(name, description);
                await refresh();
                setCircle(made.id);
                setForm("invite");
              })
            }
          />
        ) : form === "join" ? (
          <JoinForm
            busy={busy}
            onJoin={(invite) =>
              run(async () => {
                const joined = await joinCircle(invite);
                await refresh();
                setCircle(joined.id);
                setForm("none");
                await search();
              })
            }
          />
        ) : null}

        {selected ? (
          <section className="flex flex-col gap-2 p-3 rounded-md bg-base-200">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-semibold">{selected.name}</span>
              <span className="text-xs text-base-content/60">
                {tn("{count} member", "{count} members", selected.members)}
                {" · "}
                {tn("{count} book", "{count} books", selected.books)}
                {selected.readOnly ? ` · ${t("Read only")}` : ""}
              </span>
              <span className="flex gap-1 ms-auto">
                <button
                  className="btn btn-xs btn-ghost"
                  onClick={() => setForm(form === "invite" ? "none" : "invite")}
                >
                  {t("Invite")}
                </button>
                <button
                  className="btn btn-xs btn-ghost text-error"
                  onClick={() => setLeaving(true)}
                >
                  {t("Leave")}
                </button>
              </span>
            </div>
            {selected.description ? (
              <p className="text-base-content/70">{selected.description}</p>
            ) : null}
            {form === "invite" ? <InviteForm circle={selected} /> : null}
          </section>
        ) : null}

        {circles && circles.length === 0 && form === "none" ? (
          <p className="text-base-content/70">
            {t(
              "A circle is an invite-only group, such as a reading club: its members list the books they share, and get each other's. Make one and invite people, or join one with an invite.",
            )}
          </p>
        ) : null}

        {circles?.length ? (
          <>
            <input
              type="search"
              className="w-full input input-sm"
              placeholder={t("Search the books of your circles")}
              aria-label={t("Search the books of your circles")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <p className="-mt-2 text-xs text-base-content/60">
              {t("Searched on this device: your words go to nobody.")}
            </p>
            <ul className="flex flex-col gap-1 overflow-y-auto max-h-96">
              {results.map((book) => (
                <BookRow
                  key={keyOf(book)}
                  book={book}
                  allCircles={!circle}
                  owned={inLibrary.has(keyOf(book))}
                  got={got[keyOf(book)]}
                  onDownload={(relayOk) => void download(book, relayOk)}
                  onWithdraw={() =>
                    void run(async () => {
                      await unpublishInCircle(book.circle, [book.hash]);
                      await refresh();
                      await search();
                    })
                  }
                />
              ))}
              {results.length === 0 ? (
                <li className="text-base-content/60">
                  {query
                    ? t("No book found.")
                    : t(
                        "No book yet. Select books in the library, then Offer in a circle.",
                      )}
                </li>
              ) : null}
            </ul>
          </>
        ) : null}
      </div>
      <ConfirmModal
        title={t("Leave {name}?", { name: selected?.name ?? "" })}
        message={t(
          "Your books are withdrawn from it, and its catalog is forgotten on this device. To come back, you need a new invite.",
        )}
        confirmLabel={t("Leave")}
        danger
        isOpen={leaving}
        onConfirm={() =>
          void run(async () => {
            if (!selected) return;
            await leaveCircle(selected.id);
            setCircle("");
            await refresh();
            await search();
          })
        }
        handleClose={() => setLeaving(false)}
      />
    </BaseModal>
  );
}

function BookRow({
  book,
  allCircles,
  owned,
  got,
  onDownload,
  onWithdraw,
}: {
  book: CircleBook;
  allCircles: boolean;
  owned: boolean;
  got?: Got;
  onDownload: (relayOk: boolean) => void;
  onWithdraw: () => void;
}) {
  const t = useT();
  const holders = holdersOf(book);
  return (
    <li className="flex items-start gap-2 p-2 rounded-md bg-base-200">
      <div className="flex-1 min-w-0">
        <p className="font-medium truncate">{book.title}</p>
        <p className="text-xs truncate text-base-content/60">
          {[
            book.authors.join(", "),
            allCircles ? book.circleName : "",
            book.format?.toUpperCase() ?? "",
            formatSize(book.size),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p className="text-xs truncate text-base-content/60">
          {tn("Held by {names}", "Held by {names}", holders.length, {
            names: holders.join(", "),
          })}
          {owned ? ` · ${t("In your library")}` : ""}
        </p>
        {got?.state === "relay" ? (
          <p className="text-xs text-warning">
            {t(
              "The holder cannot be reached directly: the book would go through a relay server.",
            )}
          </p>
        ) : got?.state === "failed" ? (
          <p className="text-xs text-error">{got.error}</p>
        ) : null}
      </div>
      {book.mine ? (
        <button className="btn btn-xs btn-ghost" onClick={onWithdraw}>
          {t("Withdraw")}
        </button>
      ) : got?.state === "getting" ? (
        <span className="flex items-center gap-1 text-xs">
          <Spinner />
          {book.size
            ? `${Math.min(100, Math.round((got.done / book.size) * 100))}%`
            : null}
        </span>
      ) : got?.state === "done" ? (
        <span className="text-xs text-success">{t("Added")}</span>
      ) : (
        <button
          className="btn btn-xs btn-primary"
          onClick={() => onDownload(got?.state === "relay")}
        >
          {got?.state === "relay" ? t("Get anyway") : t("Get")}
        </button>
      )}
    </li>
  );
}

function CreateForm({
  onCreate,
}: {
  onCreate: (name: string, description: string) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  return (
    <form
      className="flex flex-col gap-2 p-3 rounded-md bg-base-200"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void onCreate(name, description);
      }}
    >
      <input
        className="input input-sm"
        placeholder={t("Name of the circle")}
        aria-label={t("Name of the circle")}
        maxLength={80}
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
      />
      <textarea
        className="textarea textarea-sm"
        placeholder={t("What it is about (optional)")}
        aria-label={t("Description")}
        maxLength={1000}
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="flex justify-end">
        <button className="btn btn-sm btn-primary" disabled={!name.trim()}>
          {t("Create")}
        </button>
      </div>
    </form>
  );
}

function JoinForm({
  busy,
  onJoin,
}: {
  busy: boolean;
  onJoin: (invite: string) => Promise<void>;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const invite = inviteIn(text);
  return (
    <form
      className="flex flex-col gap-2 p-3 rounded-md bg-base-200"
      onSubmit={(e) => {
        e.preventDefault();
        if (invite) void onJoin(invite);
      }}
    >
      <textarea
        className="font-mono text-xs textarea textarea-sm"
        placeholder="mdsilo-circle:…"
        aria-label={t("Invite")}
        rows={3}
        spellCheck={false}
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
      />
      <p className="text-xs text-base-content/60">
        {t(
          "Members see your display name, your node id and the books you offer; whom you get a book from sees your IP address. Members are responsible for what they share in a circle: share only books you have the right to share.",
        )}
      </p>
      <div className="flex items-center justify-end gap-2">
        {busy ? <Spinner /> : null}
        <button className="btn btn-sm btn-primary" disabled={!invite || busy}>
          {t("Join")}
        </button>
      </div>
    </form>
  );
}

function InviteForm({ circle }: { circle: CircleInfo }) {
  const t = useT();
  const [readOnly, setReadOnly] = useState(circle.readOnly);
  const [invite, setInvite] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setInvite("");
    inviteToCircle(circle.id, readOnly)
      .then((i) => live && setInvite(i))
      .catch((e: unknown) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [circle.id, readOnly]);
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" className="flex flex-wrap gap-3">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            className="radio radio-sm"
            name="invite-kind"
            disabled={circle.readOnly}
            checked={!readOnly}
            onChange={() => setReadOnly(false)}
          />
          {t("Member: can offer books, and invite")}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            className="radio radio-sm"
            name="invite-kind"
            checked={readOnly}
            onChange={() => setReadOnly(true)}
          />
          {t("Read only: can search and get books")}
        </label>
      </div>
      {error ? <p className="text-error">{error}</p> : null}
      {invite ? <ShareCode ticket={invite} /> : <Spinner />}
      <p className="text-xs text-base-content/60">
        {t(
          "Whoever has this invite can join, as long as the circle lasts: a member invite cannot be taken back. Give it only to whom you want in the circle.",
        )}
      </p>
    </div>
  );
}
