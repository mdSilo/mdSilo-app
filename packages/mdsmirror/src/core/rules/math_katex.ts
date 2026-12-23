// https://github.com/yzhang-gh/markdown-it-katex/blob/master/index.js]

/* Process inline math */
/*
Like markdown-it-simplemath, this is a stripped down, simplified version of:
https://github.com/runarberg/markdown-it-math
It only parses: the editor renders with KaTeX (math/math-nodeview.ts), others
set the renderers of the tokens.
*/

/*jslint node: true */
"use strict";

import type { MarkdownIt, StateBlock, StateInline } from "markdown-it";

// Test if potential opening or closing delimieter
// Assumes that there is a "$" at state.src[pos]
function isValidDelim(src: string, pos: number, max: number) {
  const prevChar = pos > 0 ? src.charCodeAt(pos - 1) : -1;
  const nextChar = pos + 1 < max ? src.charCodeAt(pos + 1) : -1;
  let can_open = true,
    can_close = true;

  // Check non-whitespace conditions for opening and closing, and
  // check that closing delimeter isn't followed by a number
  if (
    prevChar === 0x20 /* " " */ ||
    prevChar === 0x09 /* \t */ ||
    (nextChar >= 0x30 /* "0" */ && nextChar <= 0x39) /* "9" */
  ) {
    can_close = false;
  }
  if (nextChar === 0x20 /* " " */ || nextChar === 0x09 /* \t */) {
    can_open = false;
  }

  return {
    can_open: can_open,
    can_close: can_close,
  };
}

const isEscaped = (src: string, pos: number) => {
  let first = pos;
  while (src[first - 1] === "\\") first -= 1;
  return (pos - first) % 2 === 1;
};

/**
 * Whether the text of a link ends between: `](`, its `[` before `from`. The
 * formula would take the address: `[for $5](https://a.b/$c)`.
 */
function endsLinkText(src: string, from: number, to: number) {
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (src[i] === "[" && !isEscaped(src, i)) depth++;
    else if (src[i] === "]" && !isEscaped(src, i)) {
      if (depth > 0) depth--;
      else if (src[i + 1] === "(") {
        let closed = 0;
        for (let k = from - 1; k >= 0; k--) {
          if (src[k] === "]" && !isEscaped(src, k)) closed++;
          else if (src[k] === "[" && !isEscaped(src, k) && --closed < 0)
            return true;
        }
        return false;
      }
    }
  }
  return false;
}

/**
 * Where the formula opened by the `$` at `pos` is closed; -1 if it is none, the
 * next char if it is empty. Not looked for from `max` on, e.g. after a link text.
 */
export function inlineMathEnd(
  src: string,
  pos: number,
  max = src.length
): number {
  if (!isValidDelim(src, pos, max).can_open) return -1;
  let end = pos;
  while ((end = src.indexOf("$", end + 1)) !== -1 && end < max) {
    if (!isEscaped(src, end)) {
      if (end === pos + 1) return end;
      return isValidDelim(src, end, max).can_close &&
        !endsLinkText(src, pos + 1, end)
        ? end
        : -1;
    }
  }
  return -1;
}

function math_inline(state: StateInline, silent: boolean) {
  let token;

  if (state.src[state.pos] !== "$") {
    return false;
  }

  const start = state.pos + 1;
  const match = inlineMathEnd(state.src, state.pos, state.posMax);

  // No valid closing delimiter found.  Consume $ and continue.
  if (match === -1) {
    if (!silent) {
      state.pending += "$";
    }
    state.pos = start;
    return true;
  }

  // Check if we have empty content, ie: $$.  Do not parse.
  if (match === start) {
    if (!silent) {
      state.pending += "$$";
    }
    state.pos = start + 1;
    return true;
  }

  if (!silent) {
    token = state.push("math_inline", "math", 0);
    token.markup = "$";
    token.content = state.src.slice(start, match);
  }

  state.pos = match + 1;
  return true;
}

// from which line on, to which one, no `$$` closes a block: known once one is
// left open, not to look for it again for each `$$` after it
const unclosed = new WeakMap<
  StateBlock,
  { start: number; end: number; indent: number }
>();

function math_display(
  state: StateBlock,
  start: number,
  end: number,
  silent: boolean
) {
  let firstLine,
    lastLine,
    next,
    lastPos,
    found = false,
    pos = state.bMarks[start] + state.tShift[start],
    max = state.eMarks[start];

  if (pos + 2 > max) {
    return false;
  }
  if (state.src.slice(pos, pos + 2) !== "$$") {
    return false;
  }

  pos += 2;
  firstLine = state.src.slice(pos, max);

  if (firstLine.trim().slice(-2) === "$$") {
    // Single line expression
    firstLine = firstLine.trim().slice(0, -2);
    found = true;
  }

  const known = unclosed.get(state);
  if (
    !found &&
    known &&
    known.start <= start &&
    known.end === end &&
    known.indent === state.blkIndent
  ) {
    return false;
  }

  for (next = start; !found;) {
    next++;

    if (next >= end) {
      break;
    }

    pos = state.bMarks[next] + state.tShift[next];
    max = state.eMarks[next];

    if (pos < max && state.tShift[next] < state.blkIndent) {
      // non-empty line with negative indent should stop the list:
      break;
    }

    if (state.src.slice(pos, max).trim().slice(-2) === "$$") {
      lastPos = state.src.slice(0, max).lastIndexOf("$$");
      lastLine = state.src.slice(pos, lastPos);
      found = true;
    }
  }

  // Not closed: a text, or all that follows would be taken as math
  if (!found) {
    if (next >= end) {
      unclosed.set(state, { start, end, indent: state.blkIndent });
    }
    return false;
  }

  if (silent) {
    return true;
  }

  state.line = next + 1;

  const token = state.push("math_display", "math", 0);
  token.block = true;
  token.content =
    (firstLine && firstLine.trim() ? firstLine + "\n" : "") +
    state.getLines(start + 1, next, state.tShift[start], true) +
    (lastLine && lastLine.trim() ? lastLine : "");
  token.map = [start, state.line];
  token.markup = "$$";
  return true;
}

export default function mathTexRule(md: MarkdownIt): void {
  md.inline.ruler.after("escape", "math_inline", math_inline);
  md.block.ruler.after("blockquote", "math_display", math_display, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
}
