/**
 * RSS / Atom / JSON feed on web, stored in IndexedDB.
 * Port of src-tauri/src/feed.rs and db.rs.
 * NOTE: fetching a feed from browser is subject to CORS, a CORS proxy is used
 * as fallback, see getCorsProxy.
 */
import {
  ARTICLES,
  CHANNELS,
  KV,
  get,
  getAll,
  put,
  reqToPromise,
  tx,
} from "./idb";

export interface NewChannel {
  title: string;
  link: string;
  description: string;
  published: string;
  ty: string;
}

export interface Channel extends NewChannel {
  id: number;
}

export interface NewArticle {
  title: string;
  url: string;
  feed_link: string;
  audio_url: string;
  description: string;
  published: string;
  content: string;
  author: string;
  image: string;
}

export interface Article extends NewArticle {
  id: number;
  read_status: number;
  star_status: number;
}

export interface FeedResult {
  channel: NewChannel;
  articles: NewArticle[];
}

const childText = (el: Element | Document, ...names: string[]): string => {
  for (const name of names) {
    const found = Array.from(el.children).find(
      (c) => c.localName === name || c.nodeName === name,
    );
    if (found) return (found.textContent ?? "").trim();
  }
  return "";
};

export function parseFeed(
  xml: string,
  url: string,
  ty: string,
  title?: string | null,
): FeedResult | null {
  if (ty === "opds") return parseOpds(xml, url, title);
  if (xml.trimStart().startsWith("{"))
    return parseJsonFeed(xml, url, ty, title);
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return null;
  const root = doc.documentElement;
  const customTitle = title?.trim();

  // RSS 2.0 / 0.9x, RSS 1.0 (rdf)
  if (root.localName === "rss" || root.localName === "RDF") {
    const chan = Array.from(root.children).find(
      (c) => c.localName === "channel",
    );
    if (!chan) return null;
    const items =
      root.localName === "rss"
        ? Array.from(chan.children).filter((c) => c.localName === "item")
        : Array.from(root.children).filter((c) => c.localName === "item");
    const channel: NewChannel = {
      title: customTitle || childText(chan, "title"),
      link: url,
      description: childText(chan, "description"),
      published: childText(chan, "pubDate", "date"),
      ty,
    };
    const articles = items.map((item) => {
      const description = childText(item, "description");
      const enclosure = Array.from(item.children).find(
        (c) => c.localName === "enclosure",
      );
      const mime = enclosure?.getAttribute("type") ?? "";
      return {
        title: childText(item, "title"),
        url: childText(item, "link"),
        feed_link: url,
        audio_url: mime.startsWith("audio/")
          ? (enclosure?.getAttribute("url") ?? "")
          : "",
        description,
        published: childText(item, "pubDate", "date"),
        content: childText(item, "encoded") || description,
        author: childText(item, "author", "creator"),
        image: "",
      };
    });
    return { channel, articles };
  }

  // Atom
  if (root.localName === "feed") {
    const channel: NewChannel = {
      title: customTitle || childText(root, "title"),
      link: url,
      description: childText(root, "subtitle"),
      published: childText(root, "updated"),
      ty,
    };
    const entries = Array.from(root.children).filter(
      (c) => c.localName === "entry",
    );
    const articles = entries.map((entry) => {
      const linkEl = Array.from(entry.children).find(
        (c) => c.localName === "link",
      );
      const description = childText(entry, "summary");
      const updated = childText(entry, "updated", "published");
      const date = new Date(updated);
      return {
        title: childText(entry, "title"),
        url: linkEl?.getAttribute("href") ?? "",
        feed_link: url,
        audio_url: "",
        description,
        published: isNaN(date.getTime()) ? updated : date.toUTCString(),
        content: childText(entry, "content") || description,
        author: "",
        image: "",
      };
    });
    return { channel, articles };
  }

  return null;
}

type JsonFeedAuthor = { name?: unknown };
type JsonFeedItem = {
  id?: unknown;
  url?: unknown;
  external_url?: unknown;
  title?: unknown;
  content_html?: unknown;
  content_text?: unknown;
  summary?: unknown;
  image?: unknown;
  date_published?: unknown;
  date_modified?: unknown;
  author?: JsonFeedAuthor;
  authors?: JsonFeedAuthor[];
  attachments?: { url?: unknown; mime_type?: unknown }[];
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const isWebUrl = (v: string) => /^https?:\/\//i.test(v);

/** Plain text as HTML: escaped, its paragraphs (by blank lines) in `<p>`. */
export const htmlOfText = (text: string) =>
  text
    .split("\n\n")
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`,
    )
    .join("");

/** A JSON Feed, https://www.jsonfeed.org/version/1.1/ (and 1); as feed.rs reads it. */
function parseJsonFeed(
  text: string,
  url: string,
  ty: string,
  title?: string | null,
): FeedResult | null {
  let feed: Record<string, unknown>;
  try {
    // a BOM, if any, is not JSON
    feed = JSON.parse(text.trimStart());
  } catch {
    return null;
  }
  if (!str(feed?.version).startsWith("https://jsonfeed.org/version/"))
    return null;
  const items = Array.isArray(feed.items) ? (feed.items as JsonFeedItem[]) : [];
  const articles: NewArticle[] = items.map((item) => {
    const id = str(item.id);
    const description = str(item.summary);
    const contentText = str(item.content_text);
    const date = str(item.date_published) || str(item.date_modified);
    const time = new Date(date);
    const authors = [
      ...(item.authors ?? []),
      ...(item.author ? [item.author] : []),
    ];
    const audio = (item.attachments ?? []).find((a) =>
      str(a?.mime_type).startsWith("audio/"),
    );
    return {
      title: str(item.title),
      url: str(item.url) || str(item.external_url) || (isWebUrl(id) ? id : ""),
      feed_link: url,
      audio_url: str(audio?.url),
      description,
      published: !date || isNaN(time.getTime()) ? date : time.toUTCString(),
      content:
        str(item.content_html) ||
        (contentText ? htmlOfText(contentText) : description),
      author: authors
        .map((a) => str(a?.name))
        .filter(Boolean)
        .join(", "),
      image: str(item.image),
    };
  });
  // the newest of the articles, JSON Feed has no date of its own
  const newest = Math.max(
    ...articles
      .map((a) => new Date(a.published).getTime())
      .filter((t) => !isNaN(t)),
  );
  return {
    channel: {
      title: title?.trim() || str(feed.title),
      link: url,
      description: str(feed.description),
      published: Number.isFinite(newest) ? new Date(newest).toUTCString() : "",
      ty,
    },
    articles,
  };
}

/**
 * An OPDS catalog, OPDS 1 (Atom) or 2 (JSON): the channel only, its pages
 * browsed in the app (src/feed/opds.ts).
 */
function parseOpds(
  text: string,
  url: string,
  title?: string | null,
): FeedResult | null {
  const customTitle = title?.trim();
  if (text.trimStart().startsWith("{")) {
    try {
      const meta = (JSON.parse(text) as { metadata?: Record<string, unknown> })
        .metadata;
      if (!meta) return null;
      return {
        channel: {
          title: customTitle || str(meta.title),
          link: url,
          description: str(meta.subtitle),
          published: str(meta.modified),
          ty: "opds",
        },
        articles: [],
      };
    } catch {
      return null;
    }
  }
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return null;
  const root = doc.documentElement;
  if (root.localName !== "feed") return null;
  return {
    channel: {
      title: customTitle || childText(root, "title"),
      link: url,
      description: childText(root, "subtitle"),
      published: childText(root, "updated"),
      ty: "opds",
    },
    articles: [],
  };
}

/** KV key of the CORS proxy setting, set in src/shell/settings/CorsProxySetting.tsx */
export const CORS_PROXY_KEY = "cors_proxy";

/**
 * Public CORS proxy as the last resort, when no proxy is configured and the
 * site is on static hosting. Feed urls are sent to this third party, set a
 * proxy (e.g. web/cors-proxy-worker.mjs) or `none` in Settings to avoid it.
 */
export const PUBLIC_CORS_PROXY = "https://api.allorigins.win/raw?url={url}";

/** header set by web/cors-proxy-core.mjs, to tell the proxy from a static file server */
const PROXY_HEADER = "X-Mdsilo-Cors-Proxy";

function builtinProxyPath(): string {
  const base =
    (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ??
    "/";
  return `${base.endsWith("/") ? base : `${base}/`}__cors_proxy__`;
}

let builtinProxy: Promise<boolean> | null = null;

/** if the site is served with the built-in proxy: vite dev/preview server */
function hasBuiltinProxy(): Promise<boolean> {
  if (!builtinProxy) {
    builtinProxy = fetch(builtinProxyPath())
      .then((resp) => resp.headers.get(PROXY_HEADER) === "1")
      .catch(() => false);
  }
  return builtinProxy;
}

/** for test */
export function resetBuiltinProxy() {
  builtinProxy = null;
}

/**
 * The default CORS proxy, in order:
 * build env MDSILO_WEB_CORS_PROXY, the built-in proxy of vite dev/preview
 * server (web/cors-proxy.mjs), the public proxy on static hosting.
 */
export async function defaultCorsProxy(): Promise<string> {
  const fromEnv =
    typeof __MDSILO_CORS_PROXY__ === "string"
      ? __MDSILO_CORS_PROXY__.trim()
      : "";
  if (fromEnv) return fromEnv;
  if (await hasBuiltinProxy()) return `${builtinProxyPath()}?url={url}`;
  return PUBLIC_CORS_PROXY;
}

/** the CORS proxy in use: setting in Settings, `none` to disable, or the default */
export async function getCorsProxy(): Promise<string> {
  const value = await get<unknown>(KV, CORS_PROXY_KEY).catch(() => undefined);
  const proxy = typeof value === "string" ? value.trim() : "";
  if (proxy.toLowerCase() === "none") return "";
  return proxy || defaultCorsProxy();
}

/**
 * The proxy the user set in Settings, '' if none (empty or `none`). The only
 * one the AI is relayed by: the keys are never sent to the proxy of the site
 * (built in, or set at build time) nor to the public one.
 */
export async function getUserCorsProxy(): Promise<string> {
  const value = await get<unknown>(KV, CORS_PROXY_KEY).catch(() => undefined);
  const proxy = typeof value === "string" ? value.trim() : "";
  return proxy.toLowerCase() === "none" ? "" : proxy;
}

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/**
 * If keys sent to the proxy are encrypted on the way: an https:// proxy, or
 * an http:// one on this computer (localhost). A relative one (same site)
 * as the page is served.
 */
export function isSecureProxy(proxy: string): boolean {
  let url: URL;
  try {
    url = new URL(
      proxy.split("{url}").join(""),
      globalThis.location?.href ?? "http://localhost/",
    );
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOOPBACK.test(url.hostname);
}

/**
 * Build proxied url: `{url}` in the template is replaced with the encoded url,
 * otherwise the url is appended, e.g. `https://proxy.example.com/`
 */
export function proxiedUrl(proxy: string, url: string): string {
  return proxy.includes("{url}")
    ? proxy.split("{url}").join(encodeURIComponent(url))
    : `${proxy}${url}`;
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url);
    return resp.ok ? await resp.text() : null;
  } catch {
    // mostly blocked by CORS
    return null;
  }
}

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const resp = await fetch(url);
    return resp.ok ? new Uint8Array(await resp.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const o = m.slice(1).map(Number);
  if (o.some((n) => n > 255)) return true;
  return (
    o[0] === 0 ||
    o[0] === 10 ||
    o[0] === 127 ||
    (o[0] === 100 && o[1] >= 64 && o[1] <= 127) ||
    (o[0] === 169 && o[1] === 254) ||
    (o[0] === 172 && o[1] >= 16 && o[1] <= 31) ||
    (o[0] === 192 && o[1] === 168) ||
    (o[0] === 198 && (o[1] === 18 || o[1] === 19)) ||
    o[0] >= 224
  );
}

export function isPublicWebUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  )
    return false;
  if (isPrivateIpv4(host)) return false;
  if (host.startsWith("[") && host.endsWith("]")) {
    const ip = host.slice(1, -1).toLowerCase();
    if (
      ip === "::" ||
      ip === "::1" ||
      ip.startsWith("fe8") ||
      ip.startsWith("fe9") ||
      ip.startsWith("fea") ||
      ip.startsWith("feb") ||
      ip.startsWith("fc") ||
      ip.startsWith("fd") ||
      ip.startsWith("ff") ||
      ip.startsWith("2001:db8:")
    )
      return false;
    const mapped = /^::ffff:([0-9a-f.:]+)$/.exec(ip);
    if (mapped) {
      const tail = mapped[1];
      if (tail.includes(".")) return !isPrivateIpv4(tail);
      const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
      if (hex) {
        const hi = parseInt(hex[1], 16);
        const lo = parseInt(hex[2], 16);
        return !isPrivateIpv4(
          `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`,
        );
      }
      return false;
    }
  }
  return true;
}

/** The bytes of a page or an image: directly, else via the CORS proxy if any. */
export async function fetchUrl(
  url: string,
  publicOnly = false,
): Promise<Uint8Array> {
  if (!/^https?:\/\//i.test(url)) throw new Error(`not a web url: ${url}`);
  const isPublic = isPublicWebUrl(url);
  if (publicOnly && !isPublic)
    throw new Error(`Private or local addresses cannot be fetched: ${url}`);
  const direct = await fetchBytes(url);
  if (direct) return direct;
  const rawProxy = await getCorsProxy();
  const proxy =
    rawProxy === PUBLIC_CORS_PROXY && (publicOnly || !isPublic) ? "" : rawProxy;
  const proxied = proxy ? await fetchBytes(proxiedUrl(proxy, url)) : null;
  if (proxied) return proxied;
  throw new Error(
    `Failed to fetch ${url}${proxy ? " (also via CORS proxy)" : ""}`,
  );
}

async function processFeed(
  url: string,
  ty: string,
  title?: string | null,
): Promise<FeedResult | null> {
  // try directly first, then via the CORS proxy if any
  const direct = await fetchText(url);
  const directResult =
    direct === null ? null : parseFeed(direct, url, ty, title);
  if (directResult) return directResult;

  const proxy = await getCorsProxy();
  if (proxy) {
    const proxied = await fetchText(proxiedUrl(proxy, url));
    const result = proxied === null ? null : parseFeed(proxied, url, ty, title);
    if (result) return result;
  }
  console.error(
    `Failed to fetch feed ${url}${proxy ? " (also via CORS proxy)" : ""}`,
  );
  return null;
}

async function nextId(
  store: typeof CHANNELS | typeof ARTICLES,
): Promise<number> {
  const all = await getAll<{ id: number }>(store);
  return all.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

/** insert or ignore, return the number of inserted articles */
async function addArticles(articles: NewArticle[]): Promise<number> {
  let id = await nextId(ARTICLES);
  return tx(ARTICLES, "readwrite", async (t) => {
    const s = t.objectStore(ARTICLES);
    let num = 0;
    for (const article of articles) {
      if (!article.url) continue;
      const old = await reqToPromise(s.getKey(article.url));
      if (old !== undefined) continue;
      await reqToPromise(
        s.put({ ...article, id: id++, read_status: 0, star_status: 0 }),
      );
      num += 1;
    }
    return num;
  });
}

async function saveChannel(
  channel: NewChannel,
  articles: NewArticle[],
): Promise<number> {
  const old = await get<Channel>(CHANNELS, channel.link);
  if (!old) {
    await put(CHANNELS, { ...channel, id: await nextId(CHANNELS) });
  }
  const added = await addArticles(articles);
  // a new channel without articles, e.g. an OPDS catalog, is added still
  return added || (old ? 0 : 1);
}

export async function fetchFeed(url: string): Promise<FeedResult | null> {
  return processFeed(url, "rss");
}

export async function addChannel(
  url: string,
  ty: string,
  title: string | null,
): Promise<number> {
  const res = await processFeed(url, ty, title);
  return res ? saveChannel(res.channel, res.articles) : 0;
}

export async function importChannels(list: string[]): Promise<number> {
  let num = 0;
  for (const url of list ?? []) {
    num += await addChannel(url, "rss", null);
  }
  return num;
}

export async function getChannels(): Promise<Channel[]> {
  const channels = await getAll<Channel>(CHANNELS);
  return channels.sort((a, b) => a.id - b.id);
}

export async function deleteChannel(link: string): Promise<number> {
  return tx([CHANNELS, ARTICLES], "readwrite", async (t) => {
    const keys = await reqToPromise(
      t.objectStore(ARTICLES).index("feed_link").getAllKeys(link),
    );
    for (const key of keys) {
      await reqToPromise(t.objectStore(ARTICLES).delete(key));
    }
    const had = await reqToPromise(t.objectStore(CHANNELS).getKey(link));
    await reqToPromise(t.objectStore(CHANNELS).delete(link));
    return had !== undefined ? 1 : 0;
  });
}

/** Insert the articles (kept if there) and star them all; synced from elsewhere. */
export async function addStarredArticles(
  articles: NewArticle[],
): Promise<number> {
  await addArticles(articles);
  let num = 0;
  for (const { url } of articles) {
    if (url && (await updateArticleStarStatus(url, 1))) num += 1;
  }
  return num;
}

export async function addArticlesWithChannel(link: string): Promise<number> {
  const channel = await get<Channel>(CHANNELS, link);
  if (!channel) return 0;
  const res = await processFeed(channel.link, channel.ty || "rss");
  return res ? addArticles(res.articles) : 0;
}

export async function getArticles(
  feedLink: string | null,
  readStatus: number | null,
  starStatus: number | null,
): Promise<Article[]> {
  const articles = feedLink
    ? await getAll<Article>(ARTICLES, feedLink, "feed_link")
    : await getAll<Article>(ARTICLES);
  return articles
    .filter(
      (a) =>
        readStatus === null ||
        readStatus === undefined ||
        a.read_status === readStatus,
    )
    .filter(
      (a) =>
        starStatus === null ||
        starStatus === undefined ||
        a.star_status === starStatus,
    )
    .sort((a, b) => a.id - b.id);
}

export async function getArticleByUrl(url: string): Promise<Article | null> {
  return (await get<Article>(ARTICLES, url)) ?? null;
}

export async function getUnreadNum(): Promise<Record<string, number>> {
  const articles = await getAll<Article>(ARTICLES);
  const result: Record<string, number> = {};
  for (const a of articles) {
    if (a.read_status === 0)
      result[a.feed_link] = (result[a.feed_link] ?? 0) + 1;
  }
  return result;
}

async function updateArticles(
  match: (a: Article) => boolean,
  update: Partial<Article>,
  feedLink?: string,
): Promise<number> {
  return tx(ARTICLES, "readwrite", async (t) => {
    const s = t.objectStore(ARTICLES);
    const articles = await reqToPromise<Article[]>(
      feedLink !== undefined
        ? s.index("feed_link").getAll(feedLink)
        : s.getAll(),
    );
    let num = 0;
    for (const a of articles.filter(match)) {
      await reqToPromise(s.put({ ...a, ...update }));
      num += 1;
    }
    return num;
  });
}

async function updateOneArticle(
  url: string,
  update: Partial<Article>,
): Promise<number> {
  return tx(ARTICLES, "readwrite", async (t) => {
    const s = t.objectStore(ARTICLES);
    const article = await reqToPromise<Article | undefined>(s.get(url));
    if (!article) return 0;
    await reqToPromise(s.put({ ...article, ...update }));
    return 1;
  });
}

export function updateArticleReadStatus(
  url: string,
  status: number,
): Promise<number> {
  return updateOneArticle(url, { read_status: status });
}

export function updateArticleStarStatus(
  url: string,
  status: number,
): Promise<number> {
  return updateOneArticle(url, { star_status: status });
}

export function updateAllReadStatus(
  feedLink: string,
  readStatus: number,
): Promise<number> {
  return updateArticles(() => true, { read_status: readStatus }, feedLink);
}
