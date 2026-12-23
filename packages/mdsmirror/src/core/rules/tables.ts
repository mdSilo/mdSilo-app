import type { MarkdownIt, StateBlock, Token } from "markdown-it";
import { Attrs, Node } from "prosemirror-model";
import { MutableAttrs } from "prosemirror-tables";

const BR_TAG_REGEX = /<br\s*\/?>/i;

/**
 * Turn `<br>`, and in the cells of a table the ` \n ` they are written with,
 * into breaks. Without the spaces it is of the text: `C:\new`, `\nabla`.
 */
function withBreaks(
  children: Token[],
  inCell: boolean,
  create: (type: string, tag: string) => Token
): Token[] {
  const isText = (token?: Token): token is Token => token?.type === "text";
  const isBreak = (token: Token, i: number) => {
    if (token.type === "html_inline") return BR_TAG_REGEX.test(token.content);
    if (!inCell || token.type !== "text_special" || token.content !== "\\n") {
      return false;
    }
    const prev = children[i - 1];
    const next = children[i + 1];
    return (
      (!prev || (isText(prev) && /(?:^|\s)$/.test(prev.content))) &&
      (!next || (isText(next) && /^(?:\s|$)/.test(next.content)))
    );
  };

  const out: Token[] = [];
  // the spaces around a break are not of the text
  const pushBreak = () => {
    const last = out[out.length - 1];
    if (isText(last)) last.content = last.content.trimEnd();
    out.push(create("br", "br"));
  };
  children.forEach((child, i) => {
    if (isBreak(child, i)) {
      pushBreak();
      return;
    }
    if (!isText(child)) {
      out.push(child);
      return;
    }
    child.content.split(BR_TAG_REGEX).forEach((part, k) => {
      if (k > 0) pushBreak();
      const token = k > 0 ? create("text", "") : child;
      // the links are found by it: none in a link
      token.level = child.level;
      const afterBreak = out[out.length - 1]?.type === "br";
      token.content = afterBreak ? part.trimStart() : part;
      out.push(token);
    });
  });
  return out;
}

// a link by title with an alias, its pipe not escaped: `[[a|b]]`, `{{a|b}}`;
// or code in a cell, matched first to be left as it is
const CODE_OR_ALIAS =
  /(?<!`)(`+)(?!`)(?:\\\||[^|\n])*?(?<!`)\1(?!`)|\[\[[^[|\]\n]*[^[|\]\n\\]\|(?=[^[|\]\n]+\]\])|\{\{[^{|}\n]*[^{|}\n\\]\|(?=[^{|}\n]+\}\})/g;
// what the line under the header of a table is made of
const DELIMITER_ROW = /^[-:|][-:|\s]*$/;
// stands for that pipe while the cells are split: as long, not used in texts
const PIPE = "\uE07C";

type BlockRule = (
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean
) => boolean;

/**
 * The rule of tables, the pipe before the alias of a link kept in its cell:
 * taken for the end of the cell, it would push the last one out of the row.
 */
const withAliases =
  (table: BlockRule): BlockRule =>
  (state, startLine, endLine, silent) => {
    // a cheap check first: the rule is tried at every line
    const under = startLine + 1;
    if (
      under >= endLine ||
      !DELIMITER_ROW.test(
        state.src.slice(
          state.bMarks[under] + state.tShift[under],
          state.eMarks[under]
        )
      )
    ) {
      return table(state, startLine, endLine, silent);
    }
    // an empty line ends the table
    let last = under;
    while (last + 1 < endLine && !state.isEmpty(last + 1)) last++;

    const { src } = state;
    const from = state.bMarks[startLine];
    const to = state.eMarks[last];
    const lines = src.slice(from, to);
    if (!lines.includes("[[") && !lines.includes("{{")) {
      return table(state, startLine, endLine, silent);
    }
    if (src.includes(PIPE)) return table(state, startLine, endLine, silent);

    const first = state.tokens.length;
    // as long as before: the marks of the lines stay right
    state.src =
      src.slice(0, from) +
      lines.replace(CODE_OR_ALIAS, (found) =>
        found.startsWith("`") ? found : found.slice(0, -1) + PIPE
      ) +
      src.slice(to);
    try {
      return table(state, startLine, endLine, silent);
    } finally {
      state.src = src;
      for (const token of state.tokens.slice(first)) {
        if (token.type === "inline") {
          token.content = token.content.split(PIPE).join("|");
        }
      }
    }
  };

export default function markdownTables(md: MarkdownIt) {
  const { ruler } = md.block;
  // the rule there is: the one gone once it is off. Not found by the name of
  // its function, which a minified build changes
  const rules = ruler.getRules("");
  ruler.disable("table");
  const others = ruler.getRules("");
  const table = rules.find((rule) => !others.includes(rule));
  if (table) {
    ruler.enable("table");
    ruler.at("table", withAliases(table as BlockRule), {
      alt: ["paragraph", "reference"],
    });
  }

  // insert a new rule after the "inline" rules are parsed
  md.core.ruler.after("inline", "tables-pm", (state) => {
    const tokens = state.tokens;
    let inside = false;

    for (let i = tokens.length - 1; i > 0; i--) {
      if (inside) {
        tokens[i].level--;
      }

      if (tokens[i].type === "inline" && tokens[i].children) {
        const inCell = ["th_open", "td_open"].includes(tokens[i - 1].type);
        tokens[i].children = withBreaks(
          tokens[i].children ?? [],
          inCell,
          (type, tag) => new state.Token(type, tag, 0)
        );
      }

      // filter out incompatible tokens from markdown-it that we don't need
      // in prosemirror. thead/tbody do nothing.
      if (
        ["thead_open", "thead_close", "tbody_open", "tbody_close"].includes(
          tokens[i].type
        )
      ) {
        inside = !inside;
        tokens.splice(i, 1);
      }

      if (["th_open", "td_open"].includes(tokens[i].type)) {
        // markdown-it table parser does not return paragraphs inside the cells
        // but prosemirror requires them, so we add 'em in here.
        tokens.splice(i + 1, 0, new state.Token("paragraph_open", "p", 1));

        // markdown-it table parser stores alignment as html styles, convert
        // to a simple string here
        const tokenAttrs = tokens[i].attrs;
        if (tokenAttrs) {
          const style = String(tokenAttrs[0][1]);
          tokens[i].info = style.split(":")[1];
        }
      }

      if (["th_close", "td_close"].includes(tokens[i].type)) {
        tokens.splice(i, 0, new state.Token("paragraph_close", "p", -1));
      }
    }

    return false;
  });
}

export enum TableLayout {
  fullWidth = "full-width",
}

export interface TableAttrs {
  layout: TableLayout | null;
}

export interface CellAttrs {
  colspan: number;
  rowspan: number;
  colwidth: number[] | null;
  alignment: "center" | "left" | "right" | null;
}

/**
 * Helper to get cell attributes from a DOM node, used when pasting table content.
 *
 * @param dom DOM node to get attributes from
 * @returns Cell attributes
 */
export function getCellAttrs(dom: HTMLElement | string): Attrs {
  if (typeof dom === "string") {
    return {};
  }

  const widthAttr = dom.getAttribute("data-colwidth");
  const widths =
    widthAttr && /^\d+(,\d+)*$/.test(widthAttr)
      ? widthAttr.split(",").map(Number)
      : null;
  const colspan = Number(dom.getAttribute("colspan") || 1);

  return {
    colspan,
    rowspan: Number(dom.getAttribute("rowspan") || 1),
    colwidth: widths && widths.length === colspan ? widths : null,
    alignment:
      dom.style.textAlign === "center"
        ? "center"
        : dom.style.textAlign === "right"
        ? "right"
        : null,
    // prettier-ignore
  } as CellAttrs;
}

/**
 * Helper to serialize cell attributes on a node, used when copying table content.
 *
 * @param node Node to get attributes from
 * @returns Attributes for the cell
 */
export function setCellAttrs(node: Node): Attrs {
  const attrs: MutableAttrs = {};
  if (node.attrs.colspan !== 1) {
    attrs.colspan = node.attrs.colspan;
  }
  if (node.attrs.rowspan !== 1) {
    attrs.rowspan = node.attrs.rowspan;
  }
  if (node.attrs.alignment) {
    attrs.style = `text-align: ${node.attrs.alignment};`;
  }
  if (node.attrs.colwidth) {
    // check if isBrowser
    if (typeof window !== "undefined") {
      attrs["data-colwidth"] = node.attrs.colwidth
        .map((w: string | number) => parseInt(String(w), 10))
        .join(",");
    } else {
      attrs.style =
        (attrs.style ?? "") +
        `min-width: ${parseInt(node.attrs.colwidth[0])}px;`;
    }
  }

  return attrs;
}
