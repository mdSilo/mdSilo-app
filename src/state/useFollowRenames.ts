import { useEffect, useRef } from "react";
import { onRenamed } from "@/workspace/renames";
import { movedPath, normalizeSlash } from "@/workspace/util";
import type { DispatchType } from "./useCurrentView";
import type { ViewState } from "./viewReducer";

/** The view of a note, book or drawing follows its file renamed or moved. */
export default function useFollowRenames(
  state: ViewState,
  dispatch: DispatchType,
) {
  const current = useRef(state);
  useEffect(() => {
    current.current = state;
  }, [state]);
  useEffect(
    () =>
      onRenamed(({ from, to }) => {
        const view = current.current;
        const moved = (path?: string) =>
          path ? movedPath(normalizeSlash(path), from, to) : undefined;
        if (view.view === "md" && view.params) {
          const noteId = moved(view.params.noteId);
          const stackIds = view.params.stackIds?.map((id) => moved(id) ?? id);
          const stackChanged = Boolean(
            stackIds &&
              view.params.stackIds &&
              stackIds.some((id, i) => id !== view.params!.stackIds![i]),
          );
          if (!noteId && !stackChanged) return;
          dispatch({
            view: "md",
            params: {
              ...view.params,
              noteId: noteId ?? view.params.noteId,
              ...(stackIds ? { stackIds } : {}),
            },
          });
        } else if (view.view === "book") {
          // the book open is at the new path already: not opened again
          const path = moved(view.bookPath);
          if (path) dispatch({ view: "book", path, cfi: view.bookCfi });
        } else if (view.view === "drawing") {
          const path = moved(view.drawingPath);
          if (path) dispatch({ view: "drawing", path });
        }
      }),
    [dispatch],
  );
}
