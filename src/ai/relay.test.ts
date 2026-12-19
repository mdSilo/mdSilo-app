import { forgetRelayed, sendFromBrowser } from "./transport";

let proxy = "";
vi.mock("@/host/web/feed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/host/web/feed")>()),
  getCorsProxy: async () => proxy,
}));

const provider = { id: "p", label: "Provider" };
const init = {
  method: "POST" as const,
  headers: {
    authorization: "Bearer k",
    "content-type": "application/json",
    "anthropic-dangerous-direct-browser-access": "true",
  },
  body: "{}",
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  forgetRelayed();
});

test("directly when the browser can", async () => {
  const fetchMock = vi.fn(async () => new Response("ok"));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  const r = await sendFromBrowser(provider, "https://api.x.com/v1/a", init);
  expect(await r.text()).toBe("ok");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]).toEqual(["https://api.x.com/v1/a", init]);
});

test("blocked: through the CORS proxy set, then from the start", async () => {
  proxy = "https://my-proxy.workers.dev/?url={url}";
  const calls: [string, RequestInit][] = [];
  globalThis.fetch = vi.fn(async (url: string, opts: RequestInit) => {
    calls.push([url, opts]);
    if (url.startsWith("https://api.x.com"))
      throw new TypeError("Failed to fetch");
    return new Response("relayed");
  }) as unknown as typeof fetch;
  const r = await sendFromBrowser(provider, "https://api.x.com/v1/a", init);
  expect(await r.text()).toBe("relayed");
  expect(calls[1][0]).toBe(
    `https://my-proxy.workers.dev/?url=${encodeURIComponent("https://api.x.com/v1/a")}`,
  );
  // the same request, through the proxy
  expect(calls[1][1]).toBe(init);
  // the next one: the relay at once
  const get = { method: "GET" as const, headers: {} };
  await sendFromBrowser(provider, "https://api.x.com/v1/models", get);
  expect(calls).toHaveLength(3);
  expect(calls[2][1]).toBe(get);
});

test("no proxy set: said what to do", async () => {
  globalThis.fetch = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;
  proxy = "";
  await expect(
    sendFromBrowser(provider, "https://api.x.com/v1/a", init),
  ).rejects.toThrow(/set a CORS proxy you trust in Settings > CORS Proxy/);
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
});

test("not by an http:// proxy off localhost: the key would go unencrypted", async () => {
  globalThis.fetch = vi.fn(async (url: string) => {
    if (url.startsWith("https://api.x.com"))
      throw new TypeError("Failed to fetch");
    return new Response("relayed");
  }) as unknown as typeof fetch;
  proxy = "http://192.168.1.5:8787/?url={url}";
  await expect(
    sendFromBrowser(provider, "https://api.x.com/v1/a", init),
  ).rejects.toThrow(/http:\/\/.*unencrypted/);
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  // on this computer: fine
  proxy = "http://localhost:8787/?url={url}";
  const r = await sendFromBrowser(provider, "https://api.x.com/v1/a", init);
  expect(await r.text()).toBe("relayed");
});

test("an error of the provider: its status and text", async () => {
  globalThis.fetch = vi.fn(
    async () => new Response("bad key", { status: 401 }),
  ) as unknown as typeof fetch;
  await expect(
    sendFromBrowser(provider, "https://api.x.com/v1/a", init),
  ).rejects.toThrow("401: bad key");
});
