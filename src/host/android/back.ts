import { store } from "@/state/store";
import type { DispatchType } from "@/state/useCurrentView";
import { previousView } from "@/state/viewHistory";
import { isMobileWidth } from "@/lib/hooks/useIsMobile";
import { isPopupShown, usePopups } from "@/reader/popups";
import { openFilePath } from "@/workspace/open";

/**
 * The Back key of Android, asked by MainActivity: closes what is over the view,
 * then goes to the view before; false at the first one, the app then goes to
 * the background.
 */

declare global {
  interface Window {
    mdsiloBack?: () => boolean;
  }
}

/** closed by Escape */
const OVERLAYS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], #slash-menu-container';
/** closed by a click */
const BACKDROPS =
  '[data-testid="reader-menu-backdrop"], [data-testid="reader-sidebar-backdrop"]';

const isShown = (el: Element) => {
  if (!el.getClientRects().length) return false;
  const { visibility, pointerEvents } = getComputedStyle(el);
  return visibility !== "hidden" && pointerEvents !== "none";
};
const lastShown = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(isShown).at(-1);

// an overlay Escape does not close must not hold Back for ever
let tried: Element | undefined;

function closeOverlay(): boolean {
  const overlay = lastShown(OVERLAYS);
  if (overlay && overlay !== tried) {
    tried = overlay;
    overlay.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  }
  if (!overlay) tried = undefined;
  if (isPopupShown(usePopups.getState())) {
    usePopups.getState().clear();
    return true;
  }
  const backdrop = lastShown(BACKDROPS);
  backdrop?.click();
  return Boolean(backdrop);
}

/** On a phone, a pane covers the view: closed. */
function closePane(): boolean {
  if (!isMobileWidth()) return false;
  const { isChatOpen, isSidebarOpen, setIsChatOpen, setIsSidebarOpen } =
    store.getState();
  if (isChatOpen) setIsChatOpen(false);
  else if (isSidebarOpen) setIsSidebarOpen(false);
  else return false;
  return true;
}

function goBack(dispatch: DispatchType): boolean {
  const action = previousView();
  if (!action) return false;
  if (action.view !== "md") {
    dispatch(action);
    return true;
  }
  // a note may be gone since: the view before it then
  const { noteId } = action.params;
  openFilePath(noteId, true)
    .then((note) => {
      if (note) dispatch(action);
      else if (!goBack(dispatch)) dispatch({ view: "default" });
    })
    .catch((e) => console.error("Failed to go back to the note:", e));
  return true;
}

export const back = (dispatch: DispatchType): boolean =>
  closeOverlay() || closePane() || goBack(dispatch);

/** Answers the Back key; returns how to stop. */
export function listenToBack(dispatch: DispatchType): () => void {
  window.mdsiloBack = () => back(dispatch);
  return () => delete window.mdsiloBack;
}
