import { Mark, Node } from "prosemirror-model";
import { escapeHref, isUrlText, quoteTitle } from "../marks/Link";
import { inlineMathEnd } from "./rules/math_katex";
import { tightDelim } from "./rules/tight";

/** The delimiters of the marks read by `rules/mark` */
const DELIMS: Record<string, string> = {
  highlight: "==",
  placeholder: "!!",
  hashtag: "#",
  sup: "^",
};

// for what is not looked into: a punctuation, as what it is written with
const OPAQUE = "\uFFFC";
// the ends of a link: what is in it pairs only with what is in it
const LINK_START = "\uE000";
const LINK_END = "\uE001";
const BEFORE_LINK = /!(?=\uE000)/g;
// around what is taken as a whole, code or an address: a `$` in it closes a
// formula opened before, but opens none
const WHOLE_START = "\uE002";
const WHOLE_END = "\uE003";
const PUNCTUATION = /[\p{P}\p{S}\uE000\uE001]/u;
// `{{title}}` or `{{title|alias}}`, see rules/itemlink
const ITEM_LINK = /\{\{(?=[^{|}\n]*[^{|}\s][^{|}\n]*(?:\|[^{|}\n]+)?\}\})/g;

// from the start of a line to the end of it or of another one
const BLOCK_MATH = /(?<=^[ \t]*)\$\$(?=[^]*\$\$[ \t]*$)/gm;

// closed further on
const COMMENT = /<!--(?=[^]*-->)/g;

/** Whether no whitespace is read in the mark unless escaped */
export const isTight = (mark: Mark) => ["sub", "sup"].includes(mark.type.name);

const hasMark = (node: Node, name: string) =>
  node.marks.some((mark) => mark.type.name === name);

// the others have the whitespace at their ends written out of them, see
// `expelEnclosingWhitespace`
const KEEPS_SPACES = ["link", "code_inline", "comment_inline", "escape"];
const expels = (marks: readonly Mark[]) =>
  marks.some((mark) => !KEEPS_SPACES.includes(mark.type.name));

const whole = (str: string) => WHOLE_START + str + WHOLE_END;

/**
 * The inline content of a block as it is written, before any escape. Each char
 * is of a text, or of the syntax, which is not to be escaped.
 */
class Source {
  private chars: string[] = [];
  /** the child of a char, and its position there; none for the syntax */
  private from: ([child: number, at: number] | undefined)[] = [];

  /**
   * @param raw as seen by the rules of math and of comments, which come before
   * the ones of code, links and marks: they look into their syntax too
   */
  constructor(
    parent: Node,
    private raw: boolean
  ) {
    const delimOf = (mark: Mark, start: boolean) => {
      const { name } = mark.type;
      if (raw) {
        // code and comments: with their text
        if (["code_inline", "comment_inline"].includes(name)) return "";
        if (name !== "link") return OPAQUE;
        const { href, title } = mark.attrs;
        return start
          ? "["
          : whole(
              `](${escapeHref(href)}${title ? ` ${quoteTitle(title)}` : ""})`
            );
      }
      if (name === "link") return start ? LINK_START : LINK_END;
      return DELIMS[mark.type.name] ?? OPAQUE;
    };
    let open: readonly Mark[] = [];

    const close = (marks: readonly Mark[]) => {
      const closed = [...open].reverse().filter((m) => !m.isInSet(marks));
      if (!closed.length) return;
      const add = () =>
        closed.forEach((mark) => this.addSyntax(delimOf(mark, false)));
      if (expels(open)) this.beforeSpaces(add);
      else add();
    };

    parent.forEach((node, _, index) => {
      const { marks } = node;
      const text = node.text ?? "";
      close(marks);
      const opened = marks.filter((mark) => !mark.isInSet(open));
      const wasTight = open.some(isTight);
      open = marks;
      const lead =
        opened.length && expels(marks) ? /^\s*/.exec(text)![0].length : 0;
      if (lead) this.addText(text.slice(0, lead), index);
      opened.forEach((mark) => this.addSyntax(delimOf(mark, true)));

      if (node.type.name === "math_inline") {
        this.addSyntax(raw ? `$${node.textContent.trim()}$` : OPAQUE);
      } else if (!node.isText) {
        this.addSyntax(OPAQUE);
      } else if (hasMark(node, "code_inline")) {
        this.addSyntax(raw ? whole(`\`${text}\``) : OPAQUE);
      } else if (hasMark(node, "comment_inline")) {
        this.addSyntax(raw ? whole(`<!--${text}-->`) : OPAQUE);
      } else if (isUrlText(parent, index)) {
        this.addSyntax(raw ? whole(text) : OPAQUE);
      } else if (hasMark(node, "escape")) {
        // its first char is escaped anyway
        this.addText(OPAQUE + text.slice(1), index, lead);
      } else {
        // the spaces of a superscript are escaped, see `esc`
        const next = parent.maybeChild(index + 1);
        const inTight = !!next?.marks.some(isTight);
        const end = inTight ? text.length : text.trimEnd().length;
        this.addText(
          marks.some(isTight)
            ? text.replace(/\s/g, (space, i: number) =>
                (i < lead && !wasTight) || i >= end ? space : OPAQUE
              )
            : text,
          index,
          lead
        );
      }
    });
    close([]);
  }

  private addSyntax(str: string) {
    for (let i = 0; i < str.length; i++) {
      this.chars.push(str[i]);
      this.from.push(undefined);
    }
  }

  private beforeSpaces(add: () => void) {
    let end = this.chars.length;
    while (end > 0 && this.isText(end - 1) && /\s/.test(this.chars[end - 1])) {
      end--;
    }
    const chars = this.chars.splice(end);
    const from = this.from.splice(end);
    add();
    this.chars.push(...chars);
    this.from.push(...from);
  }

  private addText(str: string, child: number, start = 0) {
    for (let i = start; i < str.length; i++) {
      // a backslash in a text is escaped if need be: it does not escape, but
      // a space, which is seen only by the rule of superscripts
      const opaque =
        str[i] === "\\" ||
        // not of a link: they are escaped
        (this.raw && /[[\]]/.test(str[i])) ||
        (str[i - 1] === "\\" && /\s\S/.test(str.slice(i, i + 2)));
      this.chars.push(opaque ? OPAQUE : str[i]);
      this.from.push([child, i]);
    }
  }

  toString() {
    return this.chars.join("");
  }

  isText(i: number) {
    return !!this.from[i];
  }

  /** Escape the char, if it is of a text */
  escape(i: number, escapes: Escapes): boolean {
    const from = this.from[i];
    if (!from) return false;
    const [child, at] = from;
    this.chars[i] = OPAQUE;
    escapes.set(child, (escapes.get(child) ?? new Set()).add(at));
    return true;
  }
}

/** Where the runs of the char are: the index of the first, and after the last */
function runsOf(src: string, char: string): [start: number, end: number][] {
  const runs: [number, number][] = [];
  let end = 0;
  for (
    let start = src.indexOf(char);
    start >= 0;
    start = src.indexOf(char, end)
  ) {
    end = start + 1;
    while (src[end] === char) end++;
    runs.push([start, end]);
  }
  return runs;
}

/** What a run of delimiters can do, as `scanDelims` of markdown-it */
function flanking(src: string, start: number, end: number) {
  const before = src[start - 1] ?? " ";
  const after = src[end] ?? " ";
  const isSpace = (ch: string) => /\s/.test(ch);
  const isPunct = (ch: string) => PUNCTUATION.test(ch);
  return {
    open:
      !isSpace(after) &&
      (!isPunct(after) || isSpace(before) || isPunct(before)),
    close:
      !isSpace(before) &&
      (!isPunct(before) || isSpace(after) || isPunct(after)),
  };
}

/** The delimiters read as a pair, by the index of the first char of each */
function delimPairs(src: string, delim: string): [number, number][] {
  const pairs: [number, number][] = [];
  // of the text, and of the link in it
  const scopes: number[][] = [[]];
  let seen = 0;
  for (const [first, end] of runsOf(src, delim[0])) {
    for (; seen < first; seen++) {
      if (src[seen] === LINK_START) scopes.push([]);
      else if (src[seen] === LINK_END && scopes.length > 1) scopes.pop();
    }
    const openers = scopes[scopes.length - 1];
    // in a longer run, the rule takes the last ones
    const start = end - delim.length;
    if (start < first) continue;
    const can = flanking(src, start, end);
    if (delim === "^") {
      const tight = tightDelim(src, start);
      can.open &&= tight.open;
      can.close &&= tight.close;
    }
    const opener = can.close ? openers.pop() : undefined;
    if (opener !== undefined) pairs.push([opener, start]);
    else if (can.open) openers.push(start);
  }
  return pairs;
}

/** The `$` read as a pair, with a formula in it or nothing */
function mathPairs(src: string): [number, number][] {
  const pairs: [number, number][] = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === WHOLE_START) i = src.indexOf(WHOLE_END, i);
    if (src[i] !== "$") continue;
    const end = inlineMathEnd(src, i);
    if (end < 0) continue;
    pairs.push([i, end]);
    i = end;
  }
  return pairs;
}

/** The positions to escape in the texts, by the index of the child */
type Escapes = Map<number, Set<number>>;

function findEscapes(parent: Node): Escapes {
  const escapes: Escapes = new Map();
  const text = parent.textContent;

  // escape what is read as a pair with a char of a text, until there is none:
  // without one, others may pair
  const settle = (
    source: Source,
    pairsOf: (src: string) => [number, number][]
  ) => {
    for (let found = true; found;) {
      found = false;
      for (const pair of pairsOf(source.toString())) {
        for (const i of pair) found = source.escape(i, escapes) || found;
      }
    }
  };

  if (/[=!#^{]/.test(text)) {
    const source = new Source(parent, false);
    // with the link after it, it would be an image
    for (const { index } of source.toString().matchAll(BEFORE_LINK)) {
      source.escape(index, escapes);
    }
    for (const delim of Object.values(DELIMS)) {
      // right beside a delimiter, it would be taken as a part of it
      for (const [start, end] of runsOf(source.toString(), delim[0])) {
        const run = Array.from({ length: end - start }, (_, k) => start + k);
        if (run.some((i) => !source.isText(i))) {
          run.forEach((i) => source.escape(i, escapes));
        }
      }
      settle(source, (src) => delimPairs(src, delim));
    }
    for (const { index } of source.toString().matchAll(ITEM_LINK)) {
      source.escape(index, escapes);
    }
  }

  if (text.includes("<!--")) {
    const source = new Source(parent, true);
    for (const { index } of source.toString().matchAll(COMMENT)) {
      source.escape(index, escapes);
    }
  }

  // a document read without math has the formulas as text: they are kept
  if (text.includes("$") && parent.type.schema.nodes.math_inline) {
    const source = new Source(parent, true);
    // closed further on, it would be a block; if not, it is a text as it is
    for (const { index } of source.toString().matchAll(BLOCK_MATH)) {
      source.escape(index, escapes);
      source.escape(index + 1, escapes);
    }
    settle(source, (src) =>
      // an empty one is read as it is, unless it takes the `$` of a formula
      mathPairs(src).filter(
        ([i, j]) => j > i + 1 || !source.isText(i) || !source.isText(j)
      )
    );
  }
  return escapes;
}

// for all the texts of a block, one after the other
const cache = new WeakMap<Node, Escapes>();
const NONE: ReadonlySet<number> = new Set();

/**
 * The positions in the text `parent.child(index)` of what would be read as
 * markup, with something else in `parent`, and so has to be escaped: the `==`
 * of `==a==`, but not the one of `a == b`.
 */
export function pairedChars(parent: Node, index: number): ReadonlySet<number> {
  let escapes = cache.get(parent);
  if (!escapes) {
    escapes = findEscapes(parent);
    cache.set(parent, escapes);
  }
  return escapes.get(index) ?? NONE;
}
