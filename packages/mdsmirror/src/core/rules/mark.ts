// Adapted from:
// https://github.com/markdown-it/markdown-it-mark/blob/master/index.js

import type { MarkdownIt, StateInline, Token } from "markdown-it";
import { tightDelim } from "./tight";

/** Whether there is whitespace in the text between, but escaped: `\ ` */
function hasSpace(tokens: Token[], from: number, to: number) {
  for (let i = from; i < to; i++) {
    const { type, content } = tokens[i];
    if (type === "softbreak" || type === "hardbreak") return true;
    if (type !== "text") continue;
    const before = tokens[i - 1];
    const isEscaped =
      before.type === "text_special" &&
      before.content === "\\" &&
      before.markup === "\\";
    if (/\s/.test(isEscaped ? content.slice(1) : content)) return true;
  }
  return false;
}

export default function (options: {
  delim: string;
  mark: string;
  /** no whitespace in it, unless escaped */
  tight?: boolean;
}) {
  const delimCharCode = options.delim.charCodeAt(0);
  const delimLen = options.delim.length;

  return function emphasisPlugin(md: MarkdownIt) {
    function tokenize(state: StateInline, silent: boolean) {
      const start = state.pos,
        marker = state.src.charCodeAt(start);

      if (silent) {
        return false;
      }

      if (marker !== delimCharCode) {
        return false;
      }

      const scanned = state.scanDelims(state.pos, true);
      const len = scanned.length;

      if (len !== delimLen) {
        return false;
      }

      const can = options.tight
        ? tightDelim(state.src, start, state.posMax)
        : { open: true, close: true };

      const token = state.push("text", "", 0);
      token.content = options.delim;

      state.delimiters.push({
        marker,
        length: 0, // disable "rule of 3" length checks meant for emphasis
        jump: 0,
        token: state.tokens.length - 1,
        end: -1,
        open: scanned.can_open && can.open,
        close: scanned.can_close && can.close,
      });

      state.pos += scanned.length;

      return true;
    }

    // Walk through delimiter list and replace text tokens with tags
    //
    function postProcess(
      state: StateInline,
      delimiters: StateInline["delimiters"]
    ) {
      let i = 0,
        j,
        startDelim,
        endDelim,
        token;
      const loneMarkers: number[] = [],
        max = delimiters.length;

      for (i = 0; i < max; i++) {
        startDelim = delimiters[i];

        if (startDelim.marker !== delimCharCode) {
          continue;
        }

        if (startDelim.end === -1) {
          continue;
        }

        endDelim = delimiters[startDelim.end];

        // `tightDelim` looks into code and addresses too
        if (
          options.tight &&
          hasSpace(state.tokens, startDelim.token + 1, endDelim.token)
        ) {
          continue;
        }

        token = state.tokens[startDelim.token];
        token.type = `${options.mark}_open`;
        token.tag = "span";
        token.attrs = [["class", options.mark]];
        token.nesting = 1;
        token.markup = options.delim;
        token.content = "";

        token = state.tokens[endDelim.token];
        token.type = `${options.mark}_close`;
        token.tag = "span";
        token.nesting = -1;
        token.markup = options.delim;
        token.content = "";

        if (
          state.tokens[endDelim.token - 1].type === "text" &&
          state.tokens[endDelim.token - 1].content === options.delim[0]
        ) {
          loneMarkers.push(endDelim.token - 1);
        }
      }

      // If a marker sequence has an odd number of characters, it's split
      // like this: `~~~~~` -> `~` + `~~` + `~~`, leaving one marker at the
      // start of the sequence.
      //
      // So, we have to move all those markers after subsequent s_close tags.
      while (loneMarkers.length) {
        i = loneMarkers.pop() as number;
        j = i + 1;

        while (
          j < state.tokens.length &&
          state.tokens[j].type === `${options.mark}_close`
        ) {
          j++;
        }

        j--;

        if (i !== j) {
          token = state.tokens[j];
          state.tokens[j] = state.tokens[i];
          state.tokens[i] = token;
        }
      }
    }

    md.inline.ruler.before("emphasis", options.mark, tokenize);
    md.inline.ruler2.before("emphasis", options.mark, function (state) {
      let curr;
      const tokensMeta = state.tokens_meta,
        max = (state.tokens_meta || []).length;

      postProcess(state, state.delimiters);

      for (curr = 0; curr < max; curr++) {
        const delimiters = tokensMeta[curr]?.delimiters;
        if (tokensMeta[curr] && delimiters) {
          postProcess(state, delimiters);
        }
      }

      return false;
    });

    if (!options.tight) return;
    // the escaped spaces are spaces
    md.core.ruler.after("inline", `${options.mark}_space`, (state) => {
      for (const { children } of state.tokens) {
        let depth = 0;
        for (const token of children ?? []) {
          if (token.type === `${options.mark}_open`) depth++;
          else if (token.type === `${options.mark}_close`) depth--;
          else if (
            depth > 0 &&
            token.type === "text_special" &&
            token.content === "\\" &&
            token.markup === "\\"
          ) {
            // the space is in the token after it
            token.content = "";
          }
        }
      }
    });
  };
}
