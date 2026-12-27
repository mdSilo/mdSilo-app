// helper

// date
//
// string: yyyy-mm-dd  or yyyy-m-d
export const regDateStr =
  /^([0-9]{4})-(0?[1-9]|1[0-2])-(0?[1-9]|[12][0-9]|3[01])$/;

/** yyyy-m-d */
export function getStrDate(dateStr: string) {
  const date = new Date(dateStr);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

// convert yyyy-mm-dd to date
export function strToDate(str: string) {
  if (!regDateStr.test(str)) return new Date();
  const ymd = str.split("-");
  const date = new Date(Number(ymd[0]), Number(ymd[1]) - 1, Number(ymd[2]));
  return date;
}

export function dateCompare(d1: string | Date, d2: string | Date) {
  return new Date(d1).getTime() - new Date(d2).getTime();
}

export function fmtDatetime(date: string | number | Date) {
  const dt = typeof date === "number" ? date * 1000 : date;
  return new Date(dt).toLocaleString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function decodeHTMLEntity(text: string) {
  // a textarea decodes entities but never parses tags: no <img onerror>...
  const dummy = document.createElement("textarea");
  const txt = text.replace(
    // entities only, except these: &name; &#123; &#x1F;
    /&(?!(?:amp|gt|lt|quot|apos);)(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);/gi,
    (a: string) => {
      dummy.innerHTML = a;
      return dummy.value || " "; // real value
    },
  );

  return txt;
}

// device
const SM_BREAKPOINT = 640;

export const isMobile = (breakpoint: number = SM_BREAKPOINT) => {
  const winWidth = window.innerWidth;
  return winWidth <= breakpoint && winWidth !== 0;
};

/** a screen touched, no mouse: e.g. a phone, a tablet */
export const touchScreen = () =>
  window.matchMedia?.("(hover: none) and (pointer: coarse)")?.matches ?? false;

// string
//
// case Insensitive
// shared collator: localeCompare with options builds a new one on every call
const ciCollator = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

export function ciStringCompare(str1: string, str2: string) {
  return ciCollator.compare(str1, str2);
}

export function ciStringEqual(str1: string, str2: string) {
  return ciStringCompare(str1, str2) === 0;
}

// shorten a string but must include centre text
export function shortenString(txt: string, centre: string, len = 128) {
  const txtLen = txt.length;
  if (!centre) {
    return txtLen <= len ? txt : txt.substring(0, len);
  }
  if (txtLen <= len) {
    return txt.replaceAll(centre, `==${centre}==`);
  }

  const idx = txt.indexOf(centre);
  if (idx < 0) {
    return txt.substring(0, len);
  }
  const cenLen = centre.length;
  const step = Math.floor(Math.max(0, len - cenLen) / 2);
  const span1 = idx - step;
  const span2 = idx + cenLen + step;
  const start = Math.max(span1 + Math.min(txtLen - span2, 0), 0);
  const end = Math.min(txtLen, span2 - Math.min(span1, 0));

  return txt.substring(start, end).replaceAll(centre, `==${centre}==`);
}

export const countWords = (str: string) => {
  // special characters such as middle-dot, etc.
  const str0 = str.replace(/[\u007F-\u00FE]/g, " ");
  // remove all not ASCII
  // https://en.wikipedia.org/wiki/List_of_Unicode_characters
  const str1 = str0.replace(/[^!-~\d\s]+/gi, " ");
  // remove characters, number
  const str2 = str0.replace(/[!-~\d\s]+/gi, "");

  const matches1 = str1.match(/[\u00FF-\uFFFF]|\S+/g);
  const matches2 = str2.match(/[\u00FF-\uFFFF]|\S+/g);
  const count1 = matches1 ? matches1.length : 0;
  const count2 = matches2 ? matches2.length : 0;

  const count = count1 + count2;
  return count;
};

// url
// Adapted from https://stackoverflow.com/a/43467144
export const isUrl = (str: string) => {
  let url;

  try {
    url = new URL(str);
  } catch (_) {
    return false;
  }

  return url.protocol === "http:" || url.protocol === "https:";
};

export const isSVG = (s: string) => /<\s*svg[^>]*>[\s\S]*?<\/\s*svg>/i.test(s);

export const getFavicon = (url: string) => {
  if (!url) return "https://icons.duckduckgo.com/ip3/.ico";
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const host = u.hostname.toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]$)/.test(
        host,
      )
    )
      return "";
    return (
      "https://icons.duckduckgo.com/ip3/" + encodeURIComponent(host) + ".ico"
    );
  } catch {
    return "";
  }
};

// generate id
const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export function genId(num = true) {
  if (num) {
    return Date.now();
  }

  let id = "";
  for (let i = 0; i < 8; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }

  return id;
}

// bridge from frontend(emit) to injected script(listen on)
export const emitCustomEvent = (ev: string, id: string) => {
  const evt = new CustomEvent(ev, {
    bubbles: true,
    detail: { id },
  });
  document.dispatchEvent(evt);
};
