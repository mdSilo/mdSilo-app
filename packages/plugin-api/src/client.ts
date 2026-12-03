import {
  PROTOCOL,
  type AnswerMessage,
  type EventMessage,
  type EventName,
  type Events,
  type MethodName,
  type ParamsOf,
  type PluginStyle,
  type RequestMessage,
  type RequestName,
  type Requests,
  type ResultOf,
} from "./protocol";

type Handler<R extends RequestName> = (
  params: Requests[R]["params"],
) => Requests[R]["result"] | Promise<Requests[R]["result"]>;

export type ClientOptions = {
  /** the app: `window.parent` in the page of a plugin */
  target?: Pick<Window, "postMessage">;
  /** where the messages of the app come in: `window` */
  source?: Pick<Window, "addEventListener" | "removeEventListener">;
  /** expected origin of the app when posting messages (defaults to "*") */
  targetOrigin?: string;
  /** ms to wait for an answer, none by default */
  timeout?: number;
};

export type Client = {
  /** call a method of the app */
  call<M extends MethodName>(
    method: M,
    ...params: ParamsOf<M> extends void
      ? [params?: ParamsOf<M>]
      : [params: ParamsOf<M>]
  ): Promise<ResultOf<M>>;
  /** listen to an event of the app; gives the function to stop */
  on<E extends EventName>(
    event: E,
    listener: (data: Events[E]) => void,
  ): () => void;
  /** answer what the app asks: code.render, selection.action, command.run */
  handle<R extends RequestName>(request: R, handler: Handler<R>): () => void;
  /** stop listening to the app; calls waiting are rejected */
  close(): void;
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const isMessage = (data: unknown): data is { mdsilo: number } =>
  typeof data === "object" &&
  data !== null &&
  (data as { mdsilo?: unknown }).mdsilo === PROTOCOL;

/**
 * The app, for the page of a plugin:
 *
 * ```js
 * const app = createClient();
 * const text = await app.call("file.read");
 * app.on("file.changed", reload);
 * app.handle("code.render", ({ code }) => `<svg>…</svg>`);
 * ```
 */
export function createClient(options: ClientOptions = {}): Client {
  const target = options.target ?? window.parent;
  const source = options.source ?? window;
  const targetOrigin = options.targetOrigin ?? "*";
  const requireSource = !options.source;
  const post = (message: object) =>
    target.postMessage({ mdsilo: PROTOCOL, ...message }, targetOrigin);

  let seq = 0;
  let closed = false;
  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (e: Error) => void }
  >();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const handlers = new Map<string, (params: unknown) => unknown>();

  const onMessage = async (e: Event) => {
    if (closed) return;
    const event = e as MessageEvent;
    // only the app, not a frame of the page itself (fail closed on real window)
    if (requireSource) {
      if (event.source !== (target as unknown)) return;
    } else if (event.source && event.source !== (target as unknown)) {
      return;
    }
    const data: unknown = event.data;
    if (!isMessage(data)) return;
    if ("request" in data) {
      const { request, method, params } = data as RequestMessage;
      const handler = handlers.get(method);
      if (!handler) {
        try {
          post({ reply: request, error: `Unknown method: ${method}` });
        } catch {
          // parent unreachable
        }
        return;
      }
      try {
        const result = await handler(params);
        if (!closed) post({ reply: request, result });
      } catch (err) {
        if (!closed) {
          try {
            post({ reply: request, error: errorText(err) });
          } catch {
            // parent unreachable
          }
        }
      }
    } else if ("event" in data) {
      const { event: name, data: value } = data as EventMessage;
      const set = listeners.get(name);
      if (set) {
        for (const listener of [...set]) {
          try {
            listener(value);
          } catch (err) {
            console.error(err);
          }
        }
      }
    } else if ("id" in data && !Object.hasOwn(data, "method")) {
      const { id, result, error } = data as AnswerMessage;
      const pending = waiting.get(id as number);
      if (!pending) return;
      waiting.delete(id as number);
      if (error !== undefined) pending.reject(new Error(String(error)));
      else pending.resolve(result);
    }
  };
  source.addEventListener("message", onMessage);

  return {
    call: (method, ...[params]) =>
      new Promise((resolve, reject) => {
        if (closed) {
          reject(new Error("The client is closed"));
          return;
        }
        const id = ++seq;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const done =
          <T>(fn: (value: T) => void) =>
          (value: T) => {
            if (timer) clearTimeout(timer);
            fn(value);
          };
        waiting.set(id, {
          resolve: done(resolve as (value: unknown) => void),
          reject: done(reject),
        });
        if (options.timeout) {
          timer = setTimeout(() => {
            waiting.delete(id);
            reject(new Error(`No answer to ${method}`));
          }, options.timeout);
        }
        try {
          post({ id, method, params });
        } catch (err) {
          waiting.delete(id);
          if (timer) clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(errorText(err)));
        }
      }),
    on: (event, listener) => {
      if (closed) return () => {};
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      const fn = listener as (data: unknown) => void;
      set.add(fn);
      return () => set.delete(fn);
    },
    handle: (request, handler) => {
      if (closed) return () => {};
      handlers.set(request, handler as (params: unknown) => unknown);
      return () => handlers.delete(request);
    },
    close: () => {
      if (closed) return;
      closed = true;
      source.removeEventListener("message", onMessage);
      for (const pending of waiting.values())
        pending.reject(new Error("The client is closed"));
      waiting.clear();
      listeners.clear();
      handlers.clear();
    },
  };
}

const appliedVars = new WeakMap<HTMLElement, Set<string>>();

/**
 * Put the variables of the theme of the app on an element (the page by
 * default), with its font and color scheme, to look like the app:
 * `background: var(--color-base-100)`.
 */
export function applyStyle(
  style: PluginStyle,
  element: HTMLElement = document.documentElement,
) {
  const prev = appliedVars.get(element);
  const next = new Set(Object.keys(style.vars));
  if (prev) {
    for (const oldKey of prev) {
      if (!next.has(oldKey)) element.style.removeProperty(oldKey);
    }
  }
  for (const [key, value] of Object.entries(style.vars))
    element.style.setProperty(key, value);
  appliedVars.set(element, next);
  element.style.colorScheme = style.dark ? "dark" : "light";
  element.style.fontFamily = style.font;
  element.dataset.theme = style.theme;
}

/** Follow the look of the app: applied now, and on each change. */
export async function followStyle(
  client: Client,
  element: HTMLElement = document.documentElement,
): Promise<() => void> {
  let receivedUpdate = false;
  const stop = client.on("style", (style) => {
    receivedUpdate = true;
    applyStyle(style, element);
  });
  try {
    const initial = await client.call("app.style");
    if (!receivedUpdate) applyStyle(initial, element);
    return stop;
  } catch (err) {
    stop();
    throw err;
  }
}
