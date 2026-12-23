import { useEffect, useRef } from "react";
import { onNoteClosed } from "@/workspace/noteReloads";
import type { DispatchType } from "./useCurrentView";
import type { ViewState } from "./viewReducer";

/** The view of a note is left once the note is closed, e.g. on opening another folder. */
export default function useFollowClosed(
  state: ViewState,
  dispatch: DispatchType,
) {
  const current = useRef(state);
  useEffect(() => {
    current.current = state;
  }, [state]);
  useEffect(
    () =>
      onNoteClosed((noteId) => {
        const { view, params } = current.current;
        if (view === "md" && params?.noteId === noteId)
          dispatch({ view: "default" });
      }),
    [dispatch],
  );
}
