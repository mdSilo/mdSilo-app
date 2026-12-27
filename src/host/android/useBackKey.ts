import { useEffect } from "react";
import { useCurrentViewContext } from "@/state/useCurrentView";
import { isAndroid } from "@/workspace/env";
import { listenToBack } from "./back";

/** The Back key of Android, in the view of the window. */
export default function useBackKey() {
  const { dispatch } = useCurrentViewContext();
  useEffect(() => (isAndroid ? listenToBack(dispatch) : undefined), [dispatch]);
}
