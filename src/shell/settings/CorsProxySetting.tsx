import { useEffect, useState } from "react";
import { get, set } from "@/state/storage";
import { useStore } from "@/state/store";
import { BaseModal } from "@/ui/BaseModal";
import { tr, useT } from "@/i18n";

/** storage key, read by the web feed fetcher: src/host/web/feed.ts */
export const CORS_PROXY_KEY = "cors_proxy";

/** The proxy this site has of its own (built in, or set at build time), or the public one. */
type SiteProxy = { proxy: string; isPublic: boolean };

/**
 * The CORS proxy of the web version, for feeds (browsers block most of them
 * without one) and for the AI (the services that do not answer browsers,
 * relayed; see web/cors-proxy-core.mjs). Says which proxy is in use: the
 * user's, the one this site has, or the public one. The AI only by the
 * user's, and not an http:// one off localhost (src/ai/transport.ts).
 */
export function CorsProxySetting() {
  const t = useT();
  const [proxy, setProxy] = useState("");
  const [saved, setSaved] = useState("");
  const [site, setSite] = useState<SiteProxy | null>(null);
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
      .then(async (m) => {
        const proxy = await m.defaultCorsProxy();
        if (!active) return;
        setSite({ proxy, isPublic: proxy === m.PUBLIC_CORS_PROXY });
        setIsSecure(() => m.isSecureProxy);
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
  const isNone = mine.toLowerCase() === "none";
  const insecure = Boolean(mine) && !isNone && isSecure !== null && !isSecure(mine);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-base-content/80">
        {tr(
          "Used when a feed, or an AI service, can not be reached directly from the browser. {url} is replaced by the address, or the address is appended. {none} for no proxy. Empty: the proxy of this site, for feeds only.",
          { url: <code>{"{url}"}</code>, none: <code>none</code> },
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
        {isNone
          ? t("No proxy: feeds and AI connect directly only.")
          : mine
            ? t("In use: your proxy, for feeds and AI.")
            : !site
              ? null
              : site.isPublic
                ? t(
                    "This site has no proxy of its own, so feeds use a public proxy (api.allorigins.win), which can see the feed addresses. Your AI keys are never sent to it. For AI services that block browsers, set your own proxy above.",
                  )
                : tr(
                    "Feeds use this site's proxy: {proxy}. It never receives your AI keys. For AI services that block browsers, set your own proxy above.",
                    { proxy: <code className="break-all">{site.proxy}</code> },
                  )}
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
        {tr(
          "Your AI keys only go through a proxy you set here yourself, never through this site's proxy or a public one. Use one you trust, ideally your own: {worker} (free on Cloudflare Workers) or {node} (any server with Node.js).",
          {
            worker: <code>web/cors-proxy-worker.mjs</code>,
            node: <code>web/cors-proxy.mjs</code>,
          },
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
