import { useEffect, useState } from "react";
import { get, set } from "@/state/storage";
import { useStore } from "@/state/store";
import { BaseModal } from "@/ui/BaseModal";
import { tr, useT } from "@/i18n";

/** storage key, read by the web feed fetcher: src/host/web/feed.ts */
export const CORS_PROXY_KEY = "cors_proxy";

/**
 * The CORS proxy of the web version, set by the user: for feeds (browsers
 * block most of them without one) and for the AI services that do not answer
 * browsers (src/ai/transport.ts, not by an http:// one off localhost). The
 * app has no proxy of its own: empty, everything is fetched directly only.
 */
export function CorsProxySetting() {
  const t = useT();
  const [proxy, setProxy] = useState("");
  const [saved, setSaved] = useState("");
  const [isSecure, setIsSecure] = useState<((p: string) => boolean) | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    get(CORS_PROXY_KEY)
      .then((value) => {
        if (active && typeof value === "string") {
          setProxy(value);
          setSaved(value);
        }
      })
      .catch(() => undefined);
    import("@/host/web/feed")
      .then((m) => {
        if (active) setIsSecure(() => m.isSecureProxy);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    const value = proxy.trim();
    if (value === saved) return;
    await set(CORS_PROXY_KEY, value);
    setSaved(value);
  };

  const mine = saved.trim();
  const inUse = Boolean(mine) && mine.toLowerCase() !== "none";
  const insecure = inUse && isSecure !== null && !isSecure(mine);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-base-content/80">
        {tr(
          "Used when a feed, or an AI service, can not be reached directly from the browser. {url} is replaced by the address, or the address is appended. mdSilo has no proxy of its own: leave it empty to connect directly only.",
          { url: <code>{"{url}"}</code> },
        )}
      </p>
      <input
        type="text"
        aria-label={t("CORS Proxy")}
        className="w-full input input-sm"
        placeholder="https://proxy.example.com/?url={url}"
        value={proxy}
        onChange={(e) => setProxy(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
        }}
      />
      <p
        className="p-2 rounded bg-base-100 text-base-content/80"
        data-testid="cors-proxy-status"
      >
        {inUse
          ? t("In use: your proxy, for feeds and AI.")
          : t("No proxy: feeds and AI connect directly only.")}
      </p>
      {insecure && (
        <p
          className="p-2 rounded bg-warning/20 text-base-content"
          role="alert"
          data-testid="cors-proxy-insecure"
        >
          {t(
            "This address starts with http://, so your API keys would travel unencrypted. The AI will not use it. Use an https:// address (http:// is only fine for localhost).",
          )}
        </p>
      )}
      <p className="text-xs text-base-content/70">
        {t(
          "The proxy sees the addresses it fetches, and your AI keys when an AI service goes through it. Use one you trust, ideally your own.",
        )}
      </p>
    </div>
  );
}

/** The CORS proxy in a dialog of its own, from the settings (web only). */
export default function CorsProxyModal() {
  const t = useT();
  const isOpen = useStore((state) => state.isCorsProxyOpen);
  const setIsOpen = useStore((state) => state.setIsCorsProxyOpen);
  return (
    <BaseModal
      title={t("CORS Proxy")}
      isOpen={isOpen}
      handleClose={() => setIsOpen(false)}
    >
      <div className="p-3 text-left bg-base-200">
        <CorsProxySetting />
      </div>
    </BaseModal>
  );
}
