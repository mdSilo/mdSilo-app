import { useEffect } from "react";
import { onStoreHydrated, store, useStore } from "@/state/store";
import { setLanguage } from "./index";

/** apply the language of the settings, once they load and when changed */
export function useLanguage() {
  const language = useStore((state) => state.language);
  useEffect(() => {
    let active = true;
    const stop = onStoreHydrated(() => {
      if (active) void setLanguage(store.getState().language);
    });
    return () => {
      active = false;
      stop();
    };
  }, [language]);
}
