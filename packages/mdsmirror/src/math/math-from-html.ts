import { Fragment, Schema, TagParseRule } from "prosemirror-model";
import { texFromMathML } from "./tex-from-mathml";

// Wikipedia, also by its address where the classes are gone, as in what
// Readability gives; blogs of WordPress
const IMAGE = [
  'img[class*="mwe-math-fallback-image"][alt]',
  'img[src*="/media/math/render/"][alt]',
  'img[src*="/latex.php?"][alt]',
].join();

/** The element itself if it matches, or the first one in it which does */
const find = (dom: HTMLElement, selector: string) =>
  dom.matches(selector) ? dom : dom.querySelector(selector);

/** Wikipedia keeps what was written in the page, as JSON */
function wikiSourceOf(dom: HTMLElement): string {
  try {
    const data = find(dom, "math[data-mw]")?.getAttribute("data-mw");
    const source: unknown = data && JSON.parse(data)?.body?.extsrc;
    return typeof source === "string" ? source : "";
  } catch {
    return "";
  }
}

/**
 * The TeX of the math of a web page, pasted or imported. KaTeX, Wikipedia,
 * arXiv (LaTeXML)... put it beside what is shown, but where it is hidden it is
 * not copied by browsers: it is then made from the MathML.
 */
function sourceOf(dom: HTMLElement): string {
  const math = find(dom, "math");
  return (
    find(dom, 'annotation[encoding="application/x-tex"]')?.textContent ||
    wikiSourceOf(dom) ||
    math?.getAttribute("alttext") ||
    find(dom, IMAGE)?.getAttribute("alt") ||
    (math ? texFromMathML(math) : "")
  );
}

/** Whether there is math in the HTML, to read it from there */
export const hasMath = (html: string): boolean =>
  /<math[\s>]|mwe-math-fallback-image/.test(html);

/** `{\displaystyle x}` to `x`: Wikipedia puts all its math in one */
function unwrapStyle(tex: string): string {
  tex = tex.replace(/^\\(?:display|text)style(?![a-zA-Z])\s*/, "");
  const open = /^\{\\(?:display|text)style(?![a-zA-Z])\s*/.exec(tex);
  if (!open) return tex;
  let depth = 0;
  for (let i = 0; i < tex.length; i++) {
    if (tex[i] === "\\") i++;
    else if (tex[i] === "{") depth++;
    else if (tex[i] === "}" && --depth === 0) {
      // the group is all of it, not only the start: `{\displaystyle a}+b`
      return i === tex.length - 1 ? tex.slice(open[0].length, i).trim() : tex;
    }
  }
  return tex;
}

/** On one line, without comments */
function tidy(tex: string): string {
  return unwrapStyle(
    tex
      // a comment ends with its line, e.g. the `%` ending those of LaTeXML;
      // `\\%` is a percent sign, a line may end by `\\\\` before one
      .replace(/(?<!\\)((?:\\\\)*)%[^\n]*(?:\n|$)/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** The TeX of the math in an element; empty if it has none */
export const texOf = (dom: HTMLElement): string => tidy(sourceOf(dom));

const rule = (
  tag: string,
  priority: number,
  matches: (dom: HTMLElement) => boolean = () => true
): TagParseRule => ({
  tag,
  priority,
  // no TeX found: read as any other element
  getAttrs: (dom) => (matches(dom) && texOf(dom) ? null : false),
  getContent: (dom, schema: Schema) =>
    Fragment.from(schema.text(texOf(dom as HTMLElement))),
});

/** Whether one formula, as `selector` tells, is all there is in the element */
const isOnly = (selector: string) => (dom: HTMLElement) => {
  const math = dom.querySelectorAll(selector);
  return (
    math.length > 0 &&
    [...math].every((inner) => math[0].contains(inner)) &&
    [...dom.querySelectorAll("img")].every((img) => math[0].contains(img)) &&
    dom.textContent?.trim() === math[0].textContent?.trim()
  );
};

const BLOCKS = [
  ".katex-display",
  ".mwe-math-element-block",
  'math[display="block"]',
];

// before the rules of images; those of the blocks before those in a line,
// which match the same elements
export const blockMathRules: TagParseRule[] = [
  // no empty paragraph left around it
  rule("p", 70, isOnly(BLOCKS.join())),
  // Wikipedia: a formula indented; its classes may be gone
  rule("dl", 70, isOnly(`.mwe-math-element, math, ${IMAGE}`)),
  ...BLOCKS.map((selector) => rule(selector, 70)),
];

export const inlineMathRules: TagParseRule[] = [
  rule(".katex", 60),
  rule(".mwe-math-element", 60),
  rule("math", 60),
  rule(IMAGE, 60),
  // Wikipedia: what keeps math and a comma on one line, not to be seen
  {
    tag: 'span[typeof="mw:Entity"]',
    ignore: true,
    getAttrs: (dom) => (dom.textContent === "\u2060" ? null : false),
  },
];

// `\(...\)`, `\[...\]`, `$$...$$`, and `$...$` as the editor reads it: no space
// inside, no digit after (`$5, $6`)
const DELIMITED =
  /\\\((?<inline>[^]+?)\\\)|\\\[(?<block>[^]+?)\\\]|(?<![\\$])\$\$(?<dollars>(?:[^$\\]|\\[^])+?)\$\$|(?<![\\$])\$(?![\s$])(?<dollar>(?:[^$\\]|\\[^])*?(?:[^\s$\\]|\\\S))\$(?!\d)/g;

/**
 * Put `math-inline` and `math-display`, with the TeX as their text, in place
 * of the math of a page: they are read as math as well, and nothing is lost of
 * them when the page is sanitized. Also of what a script of the page would
 * show as math: `\(...\)`, `$...$`, `\[...\]`, `$$...$$`.
 */
export function markMath(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const create = (name: string, tex: string) => {
    const el = doc.createElement(name);
    el.textContent = tex;
    return el;
  };
  const mark = (rules: TagParseRule[], name: string) => {
    for (const { tag, ignore, getAttrs } of rules) {
      for (const el of root.querySelectorAll<HTMLElement>(tag)) {
        // in one which is replaced already, or not math
        if (!root.contains(el) || getAttrs?.(el) === false) continue;
        if (ignore) el.remove();
        else el.replaceWith(create(name, texOf(el)));
      }
    }
  };
  mark(blockMathRules, "math-display");
  mark(inlineMathRules, "math-inline");

  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    if (
      text.data.search(DELIMITED) < 0 ||
      text.parentElement?.closest(
        "pre, code, script, style, textarea, math-inline, math-display"
      )
    ) {
      continue;
    }
    const nodes: (string | HTMLElement)[] = [];
    let end = 0;
    for (const { 0: all, index, groups = {} } of text.data.matchAll(
      DELIMITED
    )) {
      const inline = groups.inline ?? groups.dollar;
      const tex = tidy(inline ?? groups.block ?? groups.dollars ?? "");
      // nothing in it: a text
      if (!tex) continue;
      nodes.push(
        text.data.slice(end, index),
        create(inline ? "math-inline" : "math-display", tex)
      );
      end = index + all.length;
    }
    text.replaceWith(...nodes, text.data.slice(end));
  }

  // no empty paragraph left around a block
  for (const p of root.querySelectorAll("p")) {
    const block = p.querySelector("math-display");
    if (
      block &&
      !p.querySelector("img, math-inline") &&
      p.textContent?.trim() === block.textContent
    ) {
      p.replaceWith(block);
    }
  }
}
