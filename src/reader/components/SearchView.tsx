import { memo, useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import {
  activePane,
  getView,
  type FoliateView,
  type Pane,
  type SearchMatch,
} from "../view";
import { useReaderChrome } from "../chrome";

type Group = { label: string; matches: SearchMatch[] };

// the last search asked from the toolbar: run once, not again as the tab shows again
let requestRun = 0;

/** Search in the book: the matches by chapter, highlighted in the pages. */
function SearchView() {
  const t = useT();
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWords, setWholeWords] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [progress, setProgress] = useState<number | undefined>();
  const [searched, setSearched] = useState("");
  const runRef = useRef(0);
  // the book searched, of its pane: in parallel reading the other pane may
  // be the active one by the time a match is clicked
  const searchedRef = useRef<{ view: FoliateView; pane: Pane } | null>(null);

  // the highlights of the matches go with the panel
  useEffect(
    () => () => {
      runRef.current += 1;
      searchedRef.current?.view.clearSearch();
      searchedRef.current = null;
    },
    [],
  );

  /** the book searched, if still open in its pane; else the results are of a book gone */
  const searchedView = () => {
    const searched = searchedRef.current;
    if (searched && getView(searched.pane) === searched.view)
      return searched.view;
    return undefined;
  };

  const search = async (text = query) => {
    const pane = activePane();
    const view = getView(pane);
    // the highlights of the book searched before, maybe of the other pane
    const previous = searchedRef.current?.view;
    if (previous && previous !== view) previous.clearSearch();
    searchedRef.current = view ? { view, pane } : null;
    const q = text.trim();
    const run = ++runRef.current;
    setGroups([]);
    setSearched(q);
    if (!view || !q) {
      view?.clearSearch();
      setProgress(undefined);
      return;
    }
    setProgress(0);
    const found: Group[] = [];
    try {
      for await (const result of view.search({
        query: q,
        matchCase,
        matchWholeWords: wholeWords,
      })) {
        if (run !== runRef.current) return;
        if (result === "done") break;
        if ("progress" in result) {
          setProgress(result.progress);
        } else if ("subitems" in result) {
          found.push({ label: result.label, matches: result.subitems });
          setGroups([...found]);
        } else if ("cfi" in result) {
          // a search in a section only
          found.push({ label: "", matches: [result] });
          setGroups([...found]);
        }
      }
    } catch (e) {
      console.error("Failed to search the book", e);
    }
    if (run === runRef.current) setProgress(undefined);
  };

  // the text selected, searched from the toolbar
  const request = useReaderChrome((state) => state.searchRequest);
  useEffect(() => {
    if (!request || request.seq === requestRun) return;
    const { seq } = request;
    requestRun = seq;
    setQuery(request.query);
    let finished = false;
    void search(request.query).finally(() => (finished = true));
    // stopped before it ended (the panel unmounted, or mounted again by
    // StrictMode): searched again when it mounts, not taken for done
    return () => {
      if (!finished && requestRun === seq) requestRun = 0;
    };
    // a new request only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.seq]);

  const count = groups.reduce((n, g) => n + g.matches.length, 0);

  return (
    <div className="flex flex-col h-full" data-testid="reader-search">
      <form
        className="flex flex-col gap-1 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input
          className="input input-xs w-full"
          placeholder={t("Search in the book")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t("Search in the book")}
        />
        <div className="flex items-center gap-3 text-xs">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={matchCase}
              onChange={(e) => setMatchCase(e.target.checked)}
            />
            {t("Match case")}
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={wholeWords}
              onChange={(e) => setWholeWords(e.target.checked)}
            />
            {t("Whole words")}
          </label>
        </div>
      </form>
      {progress !== undefined ? (
        <progress
          className="w-full progress progress-primary h-1"
          value={progress * 100}
          max={100}
        />
      ) : searched ? (
        <p className="px-3 text-xs text-base-content/60">
          {count === 0 ? t("Nothing found") : t("{count} found", { count })}
        </p>
      ) : null}
      <ul className="flex-1 overflow-y-auto text-sm">
        {groups.map((group, i) => (
          <li key={`${group.label}-${i}`}>
            {group.label ? (
              <div className="px-3 pt-2 text-xs font-semibold truncate text-base-content/60">
                {group.label}
              </div>
            ) : null}
            <ul>
              {group.matches.map((match) => (
                <li key={match.cfi}>
                  <button
                    className="block w-full px-3 py-1 text-left hover:bg-base-content/10"
                    onClick={() => {
                      const view = searchedView();
                      if (view) void view.goTo(match.cfi);
                      else {
                        // another book in that pane now: its results are gone
                        searchedRef.current = null;
                        setGroups([]);
                        setSearched("");
                      }
                    }}
                  >
                    {match.excerpt.pre}
                    <mark className="bg-warning/60 text-base-content">
                      {match.excerpt.match}
                    </mark>
                    {match.excerpt.post}
                  </button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default memo(SearchView);
