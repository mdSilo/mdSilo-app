/**
 * Platform-neutral core of the mdSilo CORS proxy, shared by
 * web/cors-proxy.mjs (Node, vite dev/preview server) and
 * web/cors-proxy-worker.mjs (Cloudflare Workers, for static hosting).
 * Only standard web APIs (fetch, URL, Response) are used here.
 *
 * API: GET <proxy>?url=<encoded url>
 *
 * And a relay for the AI of the web version (src/ai/transport.ts), for the
 * providers that do not answer browsers: POST <proxy>?url=<encoded url>,
 * the request (its body, and only the headers of RELAY_HEADERS: the key, the
 * version of the API…) sent on to the url, by the method of the
 * `x-mdsilo-method` header (POST by default, GET), the answer streamed back.
 * Only to the hosts of DEFAULT_RELAY_HOSTS and those added (`RELAY_HOSTS`,
 * comma separated): not an open relay of keys.
 *
 * `RELAY=off` turns the relay off: a proxy for feeds only, that never takes
 * an API key (the proxy a site deploys for all its users, see
 * .github/workflows/deploy-web.yml). The app never relays the AI by the proxy
 * of the site anyway, only by one the user set (src/ai/transport.ts).
 */

export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_REDIRECTS = 5;
export const TIMEOUT_MS = 15000;
/** response header to tell the proxy from a static file server, see src/host/web/feed.ts */
export const PROXY_HEADER = 'X-Mdsilo-Cors-Proxy';

export class ProxyError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isIPv4(ip) {
  const m = IPV4.exec(ip);
  return Boolean(m) && m.slice(1).every((n) => Number(n) <= 255);
}

function parseIPv6(ip) {
  let addr = ip.toLowerCase();
  const zone = addr.indexOf('%');
  if (zone >= 0) addr = addr.slice(0, zone);
  const parts = addr.split('::');
  if (parts.length > 2) return null;
  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.includes('.')) {
        if (i !== tokens.length - 1 || !isIPv4(t)) return null;
        const [a, b, c, d] = t.split('.').map(Number);
        out.push((a << 8) | b, (c << 8) | d);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(t)) return null;
        out.push(parseInt(t, 16));
      }
    }
    return out;
  };
  const left = parseSide(parts[0]);
  if (!left) return null;
  if (parts.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(parts[1]);
  if (!right || left.length + right.length >= 8) return null;
  const zeros = new Array(8 - left.length - right.length).fill(0);
  return [...left, ...zeros, ...right];
}

function ipv4FromWords(hi, lo) {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

/** true for loopback, private, link-local, ... addresses */
export function isPrivateIp(ip) {
  if (isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19));
  }
  const w = parseIPv6(ip);
  if (!w) return true; // fail closed on unparseable IPv6
  const allZero = (end) => {
    for (let i = 0; i < end; i++) if (w[i] !== 0) return false;
    return true;
  };
  // :: (unspecified), ::1 (loopback), ::/96 (IPv4-compatible)
  if (allZero(6)) {
    if (w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true;
    return isPrivateIp(ipv4FromWords(w[6], w[7]));
  }
  // ::ffff:0:0/96 (IPv4-mapped, including WHATWG URL hex form like ::ffff:7f00:1)
  if (allZero(5) && w[5] === 0xffff) {
    return isPrivateIp(ipv4FromWords(w[6], w[7]));
  }
  // ::ffff:0:0:0/96 (IPv4-translated)
  if (allZero(4) && w[4] === 0xffff && w[5] === 0) {
    return isPrivateIp(ipv4FromWords(w[6], w[7]));
  }
  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
  if (w[0] === 0x0064 && w[1] === 0xff9b) {
    if (w[2] === 1) return true;
    if (w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
      return isPrivateIp(ipv4FromWords(w[6], w[7]));
    }
  }
  // 100::/64 (discard-only)
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true;
  // 2002::/16 (6to4 embedding IPv4 in w[1..2])
  if (w[0] === 0x2002) {
    return isPrivateIp(ipv4FromWords(w[1], w[2]));
  }
  // fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
  if ((w[0] & 0xfe00) === 0xfc00) return true;
  if ((w[0] & 0xffc0) === 0xfe80) return true;
  if ((w[0] & 0xffc0) === 0xfec0) return true;
  if ((w[0] & 0xff00) === 0xff00) return true;
  return false;
}

/** parse and check scheme, hostname literal; `resolve` checks resolved addresses if given */
export async function assertPublicUrl(raw, resolve) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new ProxyError('Invalid url', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ProxyError('Only http(s) url is allowed', 400);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const isIpLiteral = isIPv4(host) || host.includes(':');
  if (host === 'localhost' || host.endsWith('.localhost') || (isIpLiteral && isPrivateIp(host))) {
    throw new ProxyError('Address is not allowed', 403);
  }
  if (resolve && !isIpLiteral) {
    const addrs = await resolve(host);
    if (addrs.length === 0 || addrs.some(isPrivateIp)) {
      throw new ProxyError('Address is not allowed', 403);
    }
  }
  return url;
}

/** the headers of a request relayed to an AI provider, the others dropped */
export const RELAY_HEADERS = [
  'authorization',
  'x-api-key',
  'anthropic-version',
  'anthropic-beta',
  'x-subscription-token',
  'content-type',
  'accept',
  'x-mdsilo-method',
];

/** the hosts requests are relayed to: the AI and search services the app knows */
export const DEFAULT_RELAY_HOSTS = [
  'api.anthropic.com',
  'api.openai.com',
  'openrouter.ai',
  'api.groq.com',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.together.xyz',
  'api.search.brave.com',
  'api.tavily.com',
];

/** a request relayed at most, as its body */
export const MAX_RELAY_BYTES = 30 * 1024 * 1024;

export function corsHeaders(allowOrigin = '*') {
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': RELAY_HEADERS.join(', '),
    'Access-Control-Expose-Headers': PROXY_HEADER,
    Vary: 'Origin',
    [PROXY_HEADER]: '1',
  };
}

/** fetch with redirects followed manually, so every hop is checked */
async function proxyFetch(raw, resolve, signal, doFetch = fetch) {
  let url = await assertPublicUrl(raw, resolve);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const resp = await doFetch(url, {
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent': 'mdSilo-cors-proxy',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
    });
    const location = resp.headers.get('location');
    if (resp.status >= 300 && resp.status < 400 && location) {
      url = await assertPublicUrl(new URL(location, url).href, resolve);
      continue;
    }
    return resp;
  }
  throw new ProxyError('Too many redirects', 502);
}

const PROXY_SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
};

function safeProxyContentType(raw) {
  const mime = (raw || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (mime === 'text/html' || mime === 'application/xhtml+xml' || mime === 'image/svg+xml') {
    return 'text/plain; charset=utf-8';
  }
  return raw || 'application/octet-stream';
}

async function readLimited(resp, maxBytes) {
  const declared = Number(resp.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    try { await resp.body?.cancel(); } catch {}
    throw new ProxyError('Response too large', 413);
  }
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const buf = await resp.arrayBuffer();
    if (buf.byteLength > maxBytes) throw new ProxyError('Response too large', 413);
    return buf;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ProxyError('Response too large', 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

/**
 * Handle a proxy request
 * @param {{ method: string, url: string }} req - method and full request url
 * @param {{ allowOrigin?: string, resolve?: (host: string) => Promise<string[]>, fetch?: typeof fetch }} options
 *   `fetch`: to fetch with, e.g. connecting only to addresses checked (see cors-proxy.mjs)
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: ArrayBuffer | string | null }>}
 */
export async function handleProxy(req, options = {}) {
  const headers = { ...corsHeaders(options.allowOrigin), ...PROXY_SECURITY_HEADERS };
  if (req.method === 'OPTIONS') {
    return { status: 204, headers, body: null };
  }
  if (req.method !== 'GET') {
    return { status: 405, headers, body: 'Method Not Allowed' };
  }
  const target = new URL(req.url, 'http://localhost').searchParams.get('url');
  if (!target) {
    return { status: 400, headers, body: 'Missing url' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const resp = await proxyFetch(target, options.resolve, controller.signal, options.fetch);
    const body = await readLimited(resp, MAX_BYTES);
    return {
      status: resp.status,
      headers: { ...headers, 'Content-Type': safeProxyContentType(resp.headers.get('content-type')) },
      body,
    };
  } catch (e) {
    return e instanceof ProxyError
      ? { status: e.status, headers, body: e.message }
      : { status: 502, headers, body: 'Bad Gateway' };
  } finally {
    clearTimeout(timer);
  }
}

/** If the relay is turned off by the `RELAY` setting (off, false, 0, no). */
export function relayDisabled(value = '') {
  return ['off', 'false', '0', 'no'].includes(String(value).trim().toLowerCase());
}

/** The answer of a proxy with the relay off: nothing sent on, keys included. */
export function relayOffResponse(allowOrigin) {
  return {
    status: 403,
    headers: { ...corsHeaders(allowOrigin), ...PROXY_SECURITY_HEADERS },
    body: 'This proxy is for feeds only: it does not relay AI requests or API keys',
  };
}

/** The hosts to relay to: the default ones and those added, comma separated. */
export function relayHostsOf(added = '') {
  return [
    ...DEFAULT_RELAY_HOSTS,
    ...added
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  ];
}

const hostAllowed = (host, hosts) =>
  hosts.some((h) => host === h || host.endsWith(`.${h}`));

export const RELAY_TIMEOUT_MS = 300_000;

/**
 * Relay a request to an AI provider, its answer streamed back.
 * @param {{ url: string, headers: Headers | Record<string, string | string[] | undefined>, body: BodyInit | null }} req
 * @param {{ allowOrigin?: string, relay?: boolean, relayHosts?: string[], resolve?: (host: string) => Promise<string[]>, signal?: AbortSignal, fetch?: typeof fetch }} options
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: ReadableStream | string | null }>}
 */
export async function handleRelay(req, options = {}) {
  if (options.relay === false) return relayOffResponse(options.allowOrigin);
  const headers = { ...corsHeaders(options.allowOrigin), ...PROXY_SECURITY_HEADERS };
  const target = new URL(req.url, 'http://localhost').searchParams.get('url');
  if (!target) return { status: 400, headers, body: 'Missing url' };
  const get = (name) => {
    const value = req.headers instanceof Headers ? req.headers.get(name) : req.headers[name];
    return Array.isArray(value) ? value.join(', ') : value ?? undefined;
  };
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS);
  try {
    const url = await assertPublicUrl(target, options.resolve);
    if (url.protocol !== 'https:') {
      return { status: 400, headers, body: 'Only https url is relayed' };
    }
    const host = url.hostname.toLowerCase();
    if (!hostAllowed(host, options.relayHosts ?? DEFAULT_RELAY_HOSTS)) {
      return { status: 403, headers, body: `Not relayed to ${host}: add it to RELAY_HOSTS` };
    }
    const declared = Number(get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_RELAY_BYTES) {
      return { status: 413, headers, body: 'Request too large' };
    }
    const sent = {};
    for (const name of RELAY_HEADERS) {
      const value = get(name);
      if (value && name !== 'x-mdsilo-method') sent[name] = value;
    }
    const method = get('x-mdsilo-method') === 'GET' ? 'GET' : 'POST';
    const resp = await (options.fetch ?? fetch)(url, {
      method,
      headers: sent,
      body: method === 'GET' ? undefined : req.body,
      redirect: 'manual',
      signal: controller.signal,
      // a stream as the body: sent as it comes
      ...(req.body && typeof req.body === 'object' && 'getReader' in req.body ? { duplex: 'half' } : {}),
    });
    if (resp.status >= 300 && resp.status < 400) {
      return { status: 502, headers, body: 'Redirects are not relayed' };
    }
    clearTimeout(timer);
    return {
      status: resp.status,
      headers: {
        ...headers,
        'Content-Type': resp.headers.get('content-type') || 'application/octet-stream',
        'Cache-Control': 'no-store',
      },
      body: resp.body,
    };
  } catch (e) {
    clearTimeout(timer);
    return e instanceof ProxyError
      ? { status: e.status, headers, body: e.message }
      : { status: 502, headers, body: 'Bad Gateway' };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
}
