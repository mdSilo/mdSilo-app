/**
 * A minimal CORS proxy for the web version of mdSilo, so feeds without CORS
 * headers can be fetched from browser. No dependencies, Node >= 18.
 *
 *   node web/cors-proxy.mjs                 # listen on 0.0.0.0:8787
 *   PORT=9000 ALLOW_ORIGIN=https://my.site node web/cors-proxy.mjs
 *   RELAY=off node web/cors-proxy.mjs      # feeds only, never takes an API key
 *
 * Then set the proxy in mdSilo Settings to `http://host:8787/?url={url}`.
 * It is also mounted on the vite dev / preview servers at `/__cors_proxy__`.
 * For static hosting w/o a server, see web/cors-proxy-worker.mjs.
 *
 * Only GET http(s) requests to public addresses are proxied; POST requests
 * of the AI of the web version are relayed to the AI hosts it knows (and
 * those of RELAY_HOSTS=host1,host2), see handleRelay in cors-proxy-core.mjs;
 * RELAY=off for feeds only, no API key taken.
 */
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import { lookup as dnsLookup } from 'node:dns';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { corsHeaders, handleProxy, handleRelay, isPrivateIp, MAX_RELAY_BYTES, relayDisabled, relayHostsOf, relayOffResponse } from './cors-proxy-core.mjs';

export { isPrivateIp };

const resolve = async (host) => (await dns.lookup(host, { all: true })).map((a) => a.address);

/**
 * The lookup of the connections of the proxy: the addresses a host resolves
 * to, refused if any is private. Checked as it connects, to the addresses it
 * connects to: a DNS answer changed since the URL was checked (rebinding)
 * can not lead it to a private one.
 */
export function publicLookup(hostname, options, callback) {
  dnsLookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return callback(err);
    if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) {
      const e = new Error(`Private address blocked: ${hostname}`);
      e.code = 'EPRIVATE';
      return callback(e);
    }
    if (options?.all) return callback(null, addrs);
    callback(null, addrs[0].address, addrs[0].family);
  });
}

const DECODERS = {
  gzip: () => zlib.createGunzip(),
  'x-gzip': () => zlib.createGunzip(),
  deflate: () => zlib.createInflate(),
  br: () => zlib.createBrotliDecompress(),
};

/**
 * `fetch` over node:http(s), connected by publicLookup; redirects not
 * followed (the proxy checks each), the body decoded as fetch does.
 * @type {typeof fetch}
 */
export function pinnedFetch(input, init = {}) {
  const url = new URL(String(input));
  const client = url.protocol === 'https:' ? https : http;
  const headers = { 'accept-encoding': 'gzip, deflate, br', ...(init.headers ?? {}) };
  return new Promise((resolvePromise, reject) => {
    const req = client.request(url, { method: init.method ?? 'GET', headers, lookup: publicLookup, signal: init.signal }, (res) => {
      const out = new Headers();
      for (const [name, value] of Object.entries(res.headers)) {
        if (value === undefined) continue;
        for (const v of Array.isArray(value) ? value : [value]) out.append(name, v);
      }
      const status = res.statusCode ?? 502;
      const encoding = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
      const decoder = DECODERS[encoding]?.();
      let stream = res;
      if (decoder) {
        res.on('error', (e) => decoder.destroy(e));
        stream = res.pipe(decoder);
        out.delete('content-encoding');
        out.delete('content-length');
      }
      const noBody = init.method === 'HEAD' || status === 204 || status === 304 || (status >= 100 && status < 200);
      if (noBody) res.resume();
      resolvePromise(new Response(noBody ? null : Readable.toWeb(stream), { status, statusText: res.statusMessage, headers: out }));
    });
    req.on('error', reject);
    const body = init.body;
    if (body === undefined || body === null) req.end();
    else if (typeof body === 'object' && 'getReader' in body) Readable.fromWeb(body).on('error', (e) => req.destroy(e)).pipe(req);
    else req.end(typeof body === 'string' || body instanceof Uint8Array ? body : Buffer.from(body));
  });
}

/**
 * Connect/Express style middleware: `GET <mount>?url=<encoded url>`
 * @param {{ allowOrigin?: string, relay?: boolean, relayHosts?: string, resolve?: (host: string) => Promise<string[]>, fetch?: typeof fetch }} options
 */
export function createCorsProxyHandler(options = {}) {
  // the addresses of a host, checked not private; given for tests
  const lookup = options.resolve ?? resolve;
  // connected only to public addresses, as resolved when connecting; with
  // addresses given (tests), the fetch of the platform
  const doFetch = options.fetch ?? (options.resolve ? undefined : pinnedFetch);
  return async function corsProxy(req, res) {
    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.on('close', onClose);
    try {
      let result;
      if (req.method === 'POST' && options.relay === false) {
        req.resume();
        result = relayOffResponse(options.allowOrigin);
      } else if (req.method === 'POST') {
        // the AI of the web version: the body read (a file at most), relayed
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_RELAY_BYTES) {
            const headers = corsHeaders(options.allowOrigin);
            res.statusCode = 413;
            for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
            res.end('Request too large');
            return;
          }
          chunks.push(chunk);
        }
        result = await handleRelay(
          { url: req.url || '/', headers: req.headers, body: Buffer.concat(chunks) },
          {
            allowOrigin: options.allowOrigin,
            resolve: lookup,
            relayHosts: relayHostsOf(options.relayHosts),
            signal: controller.signal,
            fetch: doFetch,
          },
        );
      } else {
        result = await handleProxy(
          { method: req.method || 'GET', url: req.url || '/' },
          { allowOrigin: options.allowOrigin, resolve: lookup, fetch: doFetch },
        );
      }
      if (res.writableEnded) return;
      res.statusCode = result.status;
      for (const [key, value] of Object.entries(result.headers)) {
        res.setHeader(key, value);
      }
      if (result.body && typeof result.body === 'object' && 'getReader' in result.body) {
        // streamed as it comes; handle stream errors without crashing the server
        const stream = Readable.fromWeb(result.body);
        stream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        res.on('close', () => stream.destroy());
        stream.pipe(res);
        return;
      }
      res.end(result.body === null ? undefined : typeof result.body === 'string' ? result.body : Buffer.from(result.body));
    } catch {
      if (!res.headersSent) {
        res.statusCode = 502;
        res.end('Bad Gateway');
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      res.off('close', onClose);
    }
  };
}

// run as a standalone server
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '0.0.0.0';
  const handler = createCorsProxyHandler({
    allowOrigin: process.env.ALLOW_ORIGIN,
    relay: !relayDisabled(process.env.RELAY),
    relayHosts: process.env.RELAY_HOSTS,
  });
  http.createServer(handler).listen(port, host, () => {
    console.log(`mdSilo CORS proxy on http://${host}:${port}/?url={url}`);
  });
}
