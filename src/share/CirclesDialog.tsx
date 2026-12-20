import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BaseModal } from "@/ui/BaseModal";
import { ConfirmModal } from "@/ui/Dialogs";
import { Spinner } from "@/ui/ui";
import { getLocale, tk, tn, useT } from "@/i18n";
import {
  bookIdOf,
  importBookFile,
  readLibrary,
  type Library,
} from "@/reader/library/library";
import { joinPath } from "@/workspace/util";
import {
  cancelReceive,
  clearReceived,
  formatSize,
  onProgress,
  RELAY_STOP,
  type PathKind,
} from "./api";
import {
  blockMember,
  circleCover,
  circleFacets,
  circleMembers,
  createCircle,
  downloadFromCircle,
  downloadId,
  holdersOf,
  holdersShown,
  inviteIn,
  inviteToCircle,
  joinCircle,
  langName,
  LARGE_CIRCLE,
  leaveCircle,
  listCircles,
  onCircles,
  onlineInCircle,
  publishInCircle,
  bestPaths,
  reachOf,
  rebuildCircle,
  searchCircles,
  viewedCircles,
  syncCircles,
  unpublishInCircle,
  type CircleBook,
  type CircleFacets,
  type CircleInfo,
  type MemberInfo,
} from "./circles";
import { relayLimitOf, useShareConfig } from "./config";
import ShareCode from "./ShareCode";

type Form = "none" | "create" | "join" | "invite" | "members";

/** a download going on, or done, by book (circle + hash) */
type Got =
  | { state: "getting"; id: string; done: number }
  /** fell back to a relay, too big: asked */
  | { state: "relay" }
  | { state: "done"; path: string }
  /** got, then offered in the circle too */
  | { state: "offered" }
  | { state: "failed"; error: string };

const keyOf = (b: CircleBook) => `${b.circle}/${b.hash}`;

const exists = (filePath: string) =>
  invoke<boolean>("file_exist", { filePath }).catch(() => false);

/** the values to choose from, the one chosen kept among them */
const withChosen = (values: string[], chosen: string) =>
  chosen && !values.includes(chosen) ? [...values, chosen] : values;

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
  // the search filtered: by format, by language; "" any
  const [format, setFormat] = useState("");
  const [lang, setLang] = useState("");
  // the books new since the circles were last looked at, only
  const [newOnly, setNewOnly] = useState(false);
  const [facets, setFacets] = useState<CircleFacets>({
    formats: [],
    langs: [],
  });
  const [inLibrary, setInLibrary] = useState<Set<string>>(() => new Set());
  const [form, setForm] = useState<Form>("none");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState<Record<string, Got>>({});
  const [leaving, setLeaving] = useState(false);
  // the members online, by node id
  const [online, setOnline] = useState<Record<string, PathKind>>({});
  // the downloads going on, cancelled if the dialog closes
  const downloads = useRef(new Set<string>());
  // the last search asked: the results of an older one, slower, not shown
  const searches = useRef(0);
  // the library, read once, again when books are added: not at each key
  const lib = useRef<Promise<Library | undefined> | undefined>(undefined);
  // whether the library's files are on this device, by path: asked once,
  // again with the library
  const onDevice = useRef(new Map<string, Promise<boolean>>());
  const library = useCallback(() => {
    lib.current ??= readLibrary(ws).catch(() => undefined);
    return lib.current;
  }, [ws]);

  const selected = circles?.find((c) => c.id === circle);

  const refresh = useCallback(async () => {
    const list = await listCircles().catch((e: unknown) => {
      setError(String(e));
      return [] as CircleInfo[];
    });
    setCircles(list);
    // the one selected gone, e.g. left or rebuilt
    setCircle((c) => (c && !list.some((l) => l.id === c) ? "" : c));
  }, []);

  const search = useCallback(async () => {
    const asked = ++searches.current;
    const [found, all] = await Promise.all([
      searchCircles(query, circle, { format, lang, newOnly }).catch(
        (e: unknown) => {
          setError(String(e));
          return [] as CircleBook[];
        },
      ),
      circleFacets(circle).catch(() => undefined),
    ]);
    if (asked !== searches.current) return;
    setResults(found);
    if (all) setFacets(all);
    const books = await library();
    // in the library, and its file on this device: the library syncs to
    // every device, its books may not
    const isHere = (file: string) => {
      const path = joinPath(ws, file);
      let known = onDevice.current.get(path);
      if (!known) {
        known = exists(path).catch(() => false);
        onDevice.current.set(path, known);
      }
      return known;
    };
    const checked = await Promise.all(
      found.map(async (b) => {
        const id = books && b.bookHash && bookIdOf(books, b.bookHash);
        const file = id ? books.books[id]?.file : undefined;
        return file && (await isHere(file)) ? keyOf(b) : undefined;
      }),
    );
    const here = new Set(checked.filter((k): k is string => !!k));
    if (asked === searches.current) setInLibrary(here);
  }, [query, circle, format, lang, newOnly, ws, library]);
  // the search as it is now, for the events subscribed once
  const searchNow = useRef(search);
  searchNow.current = search;

  // who is online: probed, which also tells them this device is a member
  const ids = (circles ?? []).map((c) => c.id).join(" ");
  const probe = useCallback(async () => {
    const found = await Promise.all(
      ids
        .split(" ")
        .filter(Boolean)
        .map((id) => onlineInCircle(id).catch(() => ({}))),
    );
    setOnline(bestPaths(found));
  }, [ids]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // the circles looked at once the dialog closes: what was new then, no
  // longer new next time; new while it is open, still new
  const shown = useRef<string[]>([]);
  shown.current = (circles ?? []).map((c) => c.id);
  useEffect(
    () => () => {
      if (shown.current.length)
        void viewedCircles(shown.current).catch(() => undefined);
    },
    [],
  );
  const newBooks = (circles ?? [])
    .filter((c) => !circle || c.id === circle)
    .reduce((n, c) => n + c.newBooks, 0);

  useEffect(() => {
    void probe();
  }, [probe]);

  useEffect(() => {
    const timer = setTimeout(() => void search(), 200);
    return () => clearTimeout(timer);
  }, [search]);

  // catalogs synced: the list and the results anew; subscribed once, not
  // again at each key typed
  useEffect(() => {
    const unlisten = onCircles(() => {
      void refresh();
      void searchNow.current();
    });
    return () => {
      void unlisten.then((f) => f());
    };
  }, [refresh]);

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
      // the library changed: read anew
      lib.current = undefined;
      onDevice.current.clear();
      onAdded(added);
      setGot((all) => ({
        ...all,
        [key]: added[0]
          ? { state: "done", path: added[0] }
          : { state: "failed", error: t("Not added to the library") },
      }));
    } catch (e) {
      // what came, not imported: not left in the inbox
      void clearReceived(id).catch(() => undefined);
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
                {c.newBooks
                  ? t("{name} ({count} new)", {
                      name: c.name,
                      count: c.newBooks,
                    })
                  : c.name}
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
                  await probe();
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
                  onClick={() =>
                    setForm(form === "members" ? "none" : "members")
                  }
                >
                  {t("Members")}
                </button>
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
            {selected.members > LARGE_CIRCLE ? (
              <p role="status" className="p-2 rounded-md bg-warning/15">
                {t(
                  "This circle has more than {count} members: the bigger a circle, the closer sharing in it is to sharing publicly. Offer only books you have the right to share with all of them.",
                  { count: LARGE_CIRCLE },
                )}
              </p>
            ) : null}
            {form === "invite" ? <InviteForm circle={selected} /> : null}
            {form === "members" ? (
              <Members
                circle={selected}
                online={online}
                onChanged={async () => {
                  await refresh();
                  await search();
                }}
                onRebuilt={async (made) => {
                  await refresh();
                  setCircle(made.id);
                  setForm("invite");
                  await search();
                }}
              />
            ) : null}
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
            {facets.formats.length > 1 ||
            facets.langs.length > 1 ||
            format ||
            lang ||
            newBooks > 0 ||
            newOnly ? (
              <div className="flex flex-wrap items-center gap-2 -mt-1">
                <select
                  className="select select-xs"
                  aria-label={t("Format")}
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                >
                  <option value="">{t("Any format")}</option>
                  {withChosen(facets.formats, format).map((f) => (
                    <option key={f} value={f}>
                      {f.toUpperCase()}
                    </option>
                  ))}
                </select>
                <select
                  className="select select-xs"
                  aria-label={t("Language")}
                  value={lang}
                  onChange={(e) => setLang(e.target.value)}
                >
                  <option value="">{t("Any language")}</option>
                  {withChosen(facets.langs, lang).map((l) => (
                    <option key={l} value={l}>
                      {langName(l, getLocale())}
                    </option>
                  ))}
                </select>
                {newBooks > 0 || newOnly ? (
                  <label className="flex items-center gap-1 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-xs"
                      checked={newOnly}
                      onChange={(e) => setNewOnly(e.target.checked)}
                    />
                    {t("New books only ({count})", { count: newBooks })}
                  </label>
                ) : null}
              </div>
            ) : null}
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
                  reach={reachOf(book, online)}
                  online={online}
                  canOffer={
                    circles?.some((c) => c.id === book.circle && !c.readOnly) ??
                    false
                  }
                  onDownload={(relayOk) => void download(book, relayOk)}
                  onOffer={(path) =>
                    void run(async () => {
                      await publishInCircle(book.circle, [
                        { path, title: book.title, authors: book.authors },
                      ]);
                      setGot((all) => ({
                        ...all,
                        [keyOf(book)]: { state: "offered" },
                      }));
                      await refresh();
                    })
                  }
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
                  {query || format || lang
                    ? t("No book found.")
                    : newOnly
                      ? t("No new book.")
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

/** the words for how a member is reached */
const reachLabel = (reach: PathKind | undefined) =>
  !reach
    ? tk("Offline")
    : reach === "relay"
      ? tk("Online, through a relay")
      : reach === "lan"
        ? tk("Online, nearby")
        : tk("Online");

/**
 * The cover of a book, got once it is in view (not for each of hundreds of
 * results at once), from its holders online first.
 */
function Cover({
  book,
  online,
}: {
  book: CircleBook;
  online: Record<string, PathKind>;
}) {
  const [url, setUrl] = useState<string | undefined>();
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  const box = useRef<HTMLDivElement>(null);
  // its holders online: asked again when one more is (found by a probe
  // after a first try failed), not at every change of others
  const holdersOnline = book.holders
    .flatMap((h) => h.nodeIds)
    .filter((n) => online[n])
    .join(" ");
  useEffect(() => {
    const el = box.current;
    if (seen || !el) return;
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [seen]);
  const got = !!url;
  useEffect(() => {
    if (!seen || got) return;
    let live = true;
    const ids = holdersOnline.split(" ").filter(Boolean);
    void circleCover(book, ids).then((u) => live && u && setUrl(u));
    return () => {
      live = false;
    };
  }, [book, seen, got, holdersOnline]);
  return url ? (
    <img src={url} alt="" className="object-cover w-8 h-12 rounded-sm" />
  ) : (
    <div ref={box} className="w-8 h-12 rounded-sm bg-base-300" aria-hidden />
  );
}

function BookRow({
  book,
  allCircles,
  owned,
  got,
  reach,
  online,
  canOffer,
  onDownload,
  onOffer,
  onWithdraw,
}: {
  book: CircleBook;
  allCircles: boolean;
  owned: boolean;
  got?: Got;
  /** how its holders are reached, the best; none online if undefined */
  reach?: PathKind;
  /** the members online, by node id */
  online: Record<string, PathKind>;
  /** this device may offer books in its circle */
  canOffer: boolean;
  onDownload: (relayOk: boolean) => void;
  onOffer: (path: string) => void;
  onWithdraw: () => void;
}) {
  const t = useT();
  const holders = holdersShown(holdersOf(book));
  return (
    <li className="flex items-start gap-2 p-2 rounded-md bg-base-200">
      <Cover book={book} online={online} />
      <div className="flex-1 min-w-0">
        <p className="font-medium truncate">
          {book.new ? (
            <span className="me-1 badge badge-sm badge-primary">
              {t("Newly added")}
            </span>
          ) : null}
          {book.title}
        </p>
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
          {holders.others
            ? tn(
                "Held by {names} and {count} other",
                "Held by {names} and {count} others",
                holders.others,
                { names: holders.names.join(", ") },
              )
            : tn("Held by {names}", "Held by {names}", holders.names.length, {
                names: holders.names.join(", "),
              })}
          {book.mine ? "" : ` · ${t(reachLabel(reach))}`}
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
        <span className="flex items-center gap-2 text-xs">
          <span className="text-success">{t("Added")}</span>
          {canOffer ? (
            <button
              className="btn btn-xs btn-ghost"
              title={t(
                "Offer your copy in the circle too: others then get it from more members, faster.",
              )}
              onClick={() => onOffer(got.path)}
            >
              {t("Also offer it")}
            </button>
          ) : null}
        </span>
      ) : got?.state === "offered" ? (
        <span className="text-xs text-success">{t("Added and offered")}</span>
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
      {text.trim() && !invite ? (
        <p role="alert" className="text-xs text-error">
          {t(
            "This is not an invite to a circle: it begins with mdsilo-circle:",
          )}
        </p>
      ) : null}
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

function Members({
  circle,
  online,
  onChanged,
  onRebuilt,
}: {
  circle: CircleInfo;
  online: Record<string, PathKind>;
  onChanged: () => Promise<void>;
  onRebuilt: (made: CircleInfo) => Promise<void>;
}) {
  const t = useT();
  const [members, setMembers] = useState<MemberInfo[] | undefined>();
  const [error, setError] = useState("");
  const [rebuilding, setRebuilding] = useState(false);

  const load = useCallback(
    () =>
      circleMembers(circle.id)
        .then(setMembers)
        .catch((e: unknown) => setError(String(e))),
    [circle.id],
  );

  useEffect(() => {
    void load();
  }, [load, circle.members]);

  const act = async (work: () => Promise<unknown>) => {
    setError("");
    try {
      await work();
      await load();
      await onChanged();
    } catch (e) {
      setError(String(e));
    }
  };

  const anyRemoved = members?.some((m) => m.blocked) ?? false;

  return (
    <div className="flex flex-col gap-2">
      {error ? <p className="text-error">{error}</p> : null}
      {!members ? (
        <Spinner />
      ) : (
        <ul className="flex flex-col gap-1">
          {members.map((m) => {
            const reach = m.me
              ? undefined
              : m.nodeIds.map((n) => online[n]).find(Boolean);
            return (
              <li key={m.author} className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    m.me || reach ? "bg-success" : "bg-base-300"
                  }`}
                  aria-hidden
                />
                <span
                  className={`flex-1 min-w-0 truncate ${
                    m.blocked ? "line-through text-base-content/50" : ""
                  }`}
                >
                  {m.name || m.author.slice(0, 8)}
                  <span className="text-xs text-base-content/60">
                    {" · "}
                    {[
                      m.me ? t("You") : t(reachLabel(reach)),
                      m.creator ? t("Creator") : "",
                      m.blocked ? t("Removed") : "",
                      tn("{count} book", "{count} books", m.books),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {circle.creator && !m.me && !m.creator ? (
                  <button
                    className={`btn btn-xs btn-ghost ${
                      m.blocked ? "" : "text-error"
                    }`}
                    onClick={() =>
                      void act(() =>
                        blockMember(circle.id, m.author, !m.blocked),
                      )
                    }
                  >
                    {m.blocked ? t("Let back") : t("Remove")}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {circle.creator ? (
        <>
          <p className="text-xs text-base-content/60">
            {t(
              "A member removed sees no more books from the members whose apps have synced, and is not served by them. Whoever has the invite can still read the catalog: to keep them out for good, rebuild the circle.",
            )}
          </p>
          <div className="flex justify-end">
            <button
              className={`btn btn-xs ${anyRemoved ? "btn-warning" : "btn-ghost"}`}
              onClick={() => setRebuilding(true)}
            >
              {t("Rebuild the circle")}
            </button>
          </div>
        </>
      ) : null}
      <ConfirmModal
        title={t("Rebuild {name}?", { name: circle.name })}
        message={t(
          "A new circle is made with the same name and your books, and this one is left. Nobody is in the new one yet: invite again those you want in it.",
        )}
        confirmLabel={t("Rebuild")}
        danger
        isOpen={rebuilding}
        onConfirm={() =>
          void act(async () => {
            const made = await rebuildCircle(circle.id);
            await onRebuilt(made);
          })
        }
        handleClose={() => setRebuilding(false)}
      />
    </div>
  );
}
