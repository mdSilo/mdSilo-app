import { store } from "@/state/store";
import type { ViewAction } from "./viewReducer";

/**
 * The views shown in this window, the last one at the end: for the Back key of
 * Android. Each with the folder open then: a view is of its folder.
 */
type Entry = { action: ViewAction; dir?: string };

const MAX_ENTRIES = 50;

let entries: Entry[] = [{ action: { view: "default" } }];

/** the same place: the same view of the same thing, a book at any page */
const placeOf = (action: ViewAction) =>
  JSON.stringify(
    action.view === "book" ? { view: "book", path: action.path } : action,
  );

export function recordView(action: ViewAction) {
  const last = entries.at(-1);
  if (last && placeOf(last.action) === placeOf(action)) return;
  entries.push({ action, dir: store.getState().initDir });
  if (entries.length > MAX_ENTRIES) entries.shift();
}

/**
 * The view before the one shown, now the last; undefined if none. The views of
 * another folder are left out. A book opens where it was left, not at the place
 * it was opened at.
 */
export function previousView(): ViewAction | undefined {
  const dir = store.getState().initDir;
  const shown = entries.pop();
  while (entries.length) {
    const last = entries[entries.length - 1];
    const { action } = last;
    // the start view is of any folder
    if (action.view === "default" || last.dir === dir)
      return action.view === "book"
        ? { view: "book", path: action.path }
        : action;
    entries.pop();
  }
  if (shown) entries = [shown];
  return undefined;
}

/** The view is still the last one, as `previousView` gave it: nothing shown since. */
export const isLastView = (action: ViewAction) =>
  entries.at(-1)?.action === action;

export function resetViewHistory() {
  entries = [{ action: { view: "default" } }];
}
