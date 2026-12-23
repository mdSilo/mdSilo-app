import { Mark, Node, NodeType } from "prosemirror-model";
import { isTight, pairedChars } from "./pairing";

// https://raw.githubusercontent.com/ProseMirror/prosemirror-markdown/master/src/to_markdown.js
// forked for table support

/**
 * Writes a node. The blocks of a document are kept once written, see
 * `serialize`: one that also reads its `parent` or `index` must declare them.
 */
type NodeSerializer = (
  state: MarkdownSerializerState,
  node: Node,
  parent: Node,
  index: number
) => void;

type MarkString =
  | string
  | ((
      state: MarkdownSerializerState,
      mark: Mark,
      parent: Node,
      index: number
    ) => string);

type MarkSerializer = {
  open: MarkString;
  close: MarkString;
  mixable?: boolean;
  escape?: boolean;
  expelEnclosingWhitespace?: boolean;
};

type NodeSerializers = Record<string, NodeSerializer>;
type MarkSerializers = Record<string, () => MarkSerializer>;

/** A line break in a cell of a table, which has to be on one line */
export const TABLE_BREAK = " \\n ";

/** What a block of a document is written as, after what, and what it leaves */
type WrittenBlock = {
  closedBelow: number;
  afterClosed: NodeType | false;
  afterBlank: boolean;
  text: string;
  closed: Node | false;
  blank: boolean;
};

// what is taken over the blocks up to its end: a comment, a block of math
const COMMENT = 1;
const MATH = 2;

/** Which of them a block opens by its text, closes, and closes after opening */
type Spans = { opens: number; closes: number; inside: number };

const spansOfBlocks = new WeakMap<Node, Spans>();

function spansOf(block: Node): Spans {
  let spans = spansOfBlocks.get(block);
  if (spans) return spans;
  const { nodes } = block.type.schema;
  let opens = 0;
  let closes = 0;
  let inside = 0;
  const visit = (node: Node) => {
    const { name } = node.type;
    let ends = 0;
    let starts = 0;
    if (name === "comment") ends = COMMENT;
    else if (name === "math_display") ends = MATH;
    else if (node.isTextblock) {
      const text = node.textBetween(0, node.content.size, "\n", "\uFFFC");
      if (
        text.includes("-->") ||
        node.children.some((child) =>
          child.marks.some((mark) => mark.type.name === "comment_inline")
        )
      ) {
        ends |= COMMENT;
      }
      if (nodes.math_display && /\$\$[ \t]*$/m.test(text)) ends |= MATH;
      if (!node.type.spec.code) {
        if (/^\s*<!--/m.test(text)) starts |= COMMENT;
        if (nodes.math_display && /^[ \t]*\$\$/m.test(text)) starts |= MATH;
      }
    } else {
      node.forEach(visit);
      return;
    }
    // in one text, see `pairedChars`
    inside |= opens & ends;
    closes |= ends;
    opens |= starts;
  };
  visit(block);
  spans = { opens, closes, inside };
  spansOfBlocks.set(block, spans);
  return spans;
}

/** For each block, which of what its text opens would be closed further on */
function closedBelow(content: Node): number[] {
  const found: number[] = new Array(content.childCount).fill(0);
  let closes = 0;
  for (let i = content.childCount - 1; i >= 0; i--) {
    const spans = spansOf(content.child(i));
    found[i] = spans.opens & (closes | spans.inside);
    closes |= spans.closes;
  }
  return found;
}

// ::- A specification for serializing a ProseMirror document as
// Markdown/CommonMark text.
export class MarkdownSerializer {
  // Construct a serializer with the given configuration. The `nodes`
  // object should map node names in a given schema to function that
  // take a serializer state and such a node, and serialize the node.
  //
  // The `marks` object should hold objects with `open` and `close`
  // properties, which hold the strings that should appear before and
  // after a piece of text marked that way, either directly or as a
  // function that takes a serializer state and a mark, and returns a
  // string. `open` and `close` can also be functions, which will be
  // called as
  //
  //     (state: MarkdownSerializerState, mark: Mark,
  //      parent: Fragment, index: number) → string
  //
  // Where `parent` and `index` allow you to inspect the mark's
  // context to see which nodes it applies to.
  //
  // Mark information objects can also have a `mixable` property
  // which, when `true`, indicates that the order in which the mark's
  // opening and closing syntax appears relative to other mixable
  // marks can be varied. (For example, you can say `**a *b***` and
  // `*a **b***`, but not `` `a *b*` ``.)
  //
  // To disable character escaping in a mark, you can give it an
  // `escape` property of `false`. Such a mark has to have the highest
  // precedence (must always be the innermost mark).
  //
  // The `expelEnclosingWhitespace` mark property causes the
  // serializer to move enclosing whitespace from inside the marks to
  // outside the marks. This is necessary for emphasis marks as
  // CommonMark does not permit enclosing whitespace inside emphasis
  // marks, see: http://spec.commonmark.org/0.26/#example-330
  constructor(
    private nodes: NodeSerializers,
    private marks: MarkSerializers
  ) {}

  // by node: those not changed by an edit are the same objects
  private written = new WeakMap<Node, WrittenBlock>();

  /**
   * Serialize the content of the given node to
   * [CommonMark](http://commonmark.org/).
   *
   * Called on every edit, so what each block is written as is kept. Between
   * the blocks, the state differs only by the block closed before, of which
   * only the type matters, by whether the output is at a new line, and by what
   * a text in the block would open with the blocks after: the delimiter, being in a list or in a table are all restored by a block.
   */
  serialize(content: Node): string {
    const state = new MarkdownSerializerState(this.nodes, this.marks);
    let out = "";
    const below = closedBelow(content);

    content.forEach((node, _, index) => {
      const afterClosed = state.closed && state.closed.type;
      const afterBlank = state.blank;
      let block = this.written.get(node);
      if (
        !block ||
        block.afterClosed !== afterClosed ||
        block.afterBlank !== afterBlank ||
        block.closedBelow !== below[index]
      ) {
        state.out = "";
        state.closedBelow = below[index];
        state.render(node, content, index);
        block = {
          closedBelow: below[index],
          afterClosed,
          afterBlank,
          text: state.out,
          closed: state.closed,
          blank: state.blank,
        };
        // not if it depends on where it is: on its parent, its index
        if (this.nodes[node.type.name].length <= 2) {
          this.written.set(node, block);
        }
      } else {
        state.closed = block.closed;
        state.blank = block.blank;
      }
      out += block.text;
    });

    return out;
  }
}

/**
 * The positions of the brackets of footnotes like `[^1]` in `str`: they are
 * not links, keep them as is instead of escaping, unless they could be one:
 * followed by `(` or `[`, or a link reference definition `[^1]: url`.
 */
function footnoteBrackets(str: string, startOfLine: boolean): Set<number> {
  const keep = new Set<number>();
  if (!str.includes("[^")) return keep;
  const footnote = /\[\^[^\s[\]\\]+\](?![([])/g;
  let m: RegExpExecArray | null;
  while ((m = footnote.exec(str))) {
    const end = m.index + m[0].length;
    if (m.index === 0 && startOfLine && str[end] === ":") {
      // `[^1]: the text` is not a definition, but `[^1]: url "title"` is
      const rest = str
        .slice(end + 1)
        .trim()
        .split(/\s+/);
      if (rest.length < 2 || /^["'(]/.test(rest[1]) || /^</.test(rest[0])) {
        continue;
      }
    }
    keep.add(m.index).add(end - 1);
  }
  return keep;
}

/**
 * The brackets of the type of a callout, `> [!note]`, at the start of a quote:
 * kept as they are, not escaped, unless it could be a link.
 */
function calloutBrackets(str: string, around: Around): number[] {
  const type = /^\[![^\s[\]\\]+\](?![([:])/.exec(str)?.[0];
  if (!type || (type.length === str.length && around.after)) return [];
  return [0, type.length - 1];
}

/** Whether inline content is right before or after a text. */
export type Around = {
  before?: boolean;
  after?: boolean;
  /** the positions of what would be read as markup, see `pairedChars` */
  paired?: ReadonlySet<number>;
  /** no whitespace is allowed unless escaped, in `~a\ b~` */
  tight?: boolean;
};

/** Whether the inline siblings of `parent.child(index)` may touch its text. */
export function textAround(
  parent: Node | undefined,
  index: number | undefined
): Around {
  if (!parent || index === undefined) return {};
  const tight = parent.child(index).marks.some(isTight);
  return {
    // a `~` in a subscript may pair with the ones of it
    before: index > 0 || tight,
    after: index < parent.childCount - 1 || tight,
    paired: pairedChars(parent, index),
    tight,
  };
}

/**
 * Whether the `~` at `i` may be read as markup, i.e. strikethrough `~~x~~`
 * or subscript `~x~`, which has no whitespace inside: so it is escaped.
 * Otherwise it is kept as is, e.g. `~/notes` or `~5 min`.
 */
function tildeMayPair(str: string, i: number, around: Around): boolean {
  // the whitespace there is escaped: any one ends the subscript
  if (around.tight) return true;
  if (str[i - 1] === "~" || str[i + 1] === "~") return true;
  for (let j = i - 1; ; j--) {
    if (j < 0) {
      if (around.before) return true;
      break;
    }
    if (/\s/.test(str[j]) && str[j - 1] !== "\\") break;
    if (str[j] === "~") return true;
  }
  for (let j = i + 1; ; j++) {
    if (j >= str.length) return !!around.after;
    if (/\s/.test(str[j]) && str[j - 1] !== "\\") return false;
    if (str[j] === "~") return true;
  }
}

// ::- This is an object used to track state and expose
// methods related to markdown serialization. Instances are passed to
// node and mark serialization methods (see `toMarkdown`).
export class MarkdownSerializerState {
  inTable = false;
  inList = false;
  inTightList = false;
  /** the block just closed: what follows is written after an empty line */
  closed: Node | false = false;
  /** what each line starts with, e.g. in a blockquote */
  delim = "";
  out = "";
  // the output is empty or ends with a newline
  blank = true;
  // only the marker of a block, e.g. `- ` or `> `, is before on the line
  private afterMarker = false;
  // the inline content being written has something before, e.g. a text or an
  // image, on a line above if at the start of a line
  private hasText = false;
  /** what a text would open with the blocks after, see `spansOf` */
  closedBelow = 0;

  constructor(
    private nodes: NodeSerializers,
    private marks: MarkSerializers
  ) {}

  flushClose(size = 2) {
    if (this.closed) {
      if (!this.atBlank()) {
        this.append("\n");
      }
      if (size > 1) {
        let delimMin = this.delim;
        const trim = /\s+$/.exec(delimMin);
        if (trim) {
          delimMin = delimMin.slice(0, delimMin.length - trim[0].length);
        }
        for (let i = 1; i < size; i++) {
          this.append(delimMin + "\n");
        }
      }
      this.closed = false;
    }
  }

  // Render a block, prefixing each line with `delim`, and the first
  // line in `firstDelim`. `node` should be the node that is closed at
  // the end of the block, and `f` is a function that renders the
  // content of the block.
  wrapBlock(
    delim: string,
    firstDelim: string | undefined,
    node: Node,
    f: () => void
  ) {
    const old = this.delim;
    this.write(firstDelim || delim);
    this.afterMarker = true;
    this.delim += delim;
    f();
    this.delim = old;
    this.closeBlock(node);
  }

  // Add to the output. Whether it ends with a newline is kept here: reading
  // the output, a rope of all the pieces, would flatten it on every check.
  append(text: string) {
    if (text) {
      this.out += text;
      this.blank = text.endsWith("\n");
      this.afterMarker = false;
    }
  }

  atBlank() {
    return this.blank;
  }

  /** Whether what is written next starts a line, of the block it is in */
  atLineStart() {
    return this.blank || !!this.closed || this.afterMarker;
  }

  // Ensure the current content ends with a newline.
  ensureNewLine() {
    if (!this.atBlank()) {
      this.append("\n");
    }
  }

  // Prepare the state for writing output (closing closed paragraphs,
  // adding delimiters, and so on), and then optionally add content
  // (unescaped) to the output.
  write(content?: string) {
    this.flushClose();
    if (this.delim && this.atBlank()) {
      this.append(this.delim);
      this.afterMarker = true;
    }
    if (content) {
      this.append(content);
      this.hasText = true;
    }
  }

  // Close the block for the given node.
  closeBlock(node: Node) {
    this.closed = node;
    this.afterMarker = false;
  }

  // Add the given text to the document. When escape is not `false`,
  // it will be escaped.
  // `around` tells whether inline content is next to the text, see `esc`.
  // `offset` is where it starts in the text that `around` is of.
  text(text: string, escape?: boolean, around: Around = {}, offset = 0) {
    const { paired, tight } = around;
    // of the same length: the positions of `paired` are kept
    const lines = (tight ? text.replace(/\n/g, " ") : text).split("\n");
    let start = offset;
    for (let i = 0; i < lines.length; i++) {
      const startOfLine = this.atLineStart();
      const underText = startOfLine && this.hasText;
      this.write();
      const lineAround = {
        before: i === 0 && around.before,
        after: i === lines.length - 1 && around.after,
        paired,
        tight,
      };
      let line = lines[i];
      if (escape !== false) {
        if (startOfLine && i === 0) {
          // not read, and indented so far, the block would be read as code
          line = line.replace(/^[ \t]+/, "");
        }
        line = this.esc(
          line,
          startOfLine,
          lineAround,
          start + lines[i].length - line.length
        );
        // under a line of text, it would make a heading of it
        if (underText) line = line.replace(/^[ \t]{0,3}(?==+\s*$)/, "$&\\");
      }
      this.append(line);
      if (line) this.hasText = true;
      start += lines[i].length + 1;
      if (i !== lines.length - 1) {
        this.append("\n");
      }
    }
  }

  // Render the given node as a block.
  render(node: Node, parent: Node, index: number) {
    this.nodes[node.type.name](this, node, parent, index);
  }

  // Render the contents of `parent` as block nodes.
  renderContent(parent: Node) {
    parent.forEach((node, _, i) => this.render(node, parent, i));
  }

  // Render the contents of `parent` as inline content.
  renderInline(parent: Node) {
    const active: Mark[] = [];
    this.hasText = false;
    let trailing = "";
    const closeTo = (keep: number, index: number) => {
      while (keep < active.length) {
        const close = this.markString(
          active.pop() as Mark,
          false,
          parent,
          index
        );
        // nothing to write: keep the state, e.g. at the start of a line
        if (close) {
          this.text(close, false);
        }
      }
    };
    const progress = (node: Node | null, _: unknown, index: number) => {
      let marks: readonly Mark[] = node ? node.marks : [];

      // Remove marks from `hard_break` that are the last node inside
      // that mark to prevent parser edge cases with new lines just
      // before closing marks.
      // (FIXME it'd be nice if we had a schema-agnostic way to
      // identify nodes that serialize as hard breaks)
      if (node && node.type.name === "hard_break") {
        marks = marks.filter((m) => {
          if (index + 1 === parent.childCount) {
            return false;
          }
          const next = parent.child(index + 1);
          return (
            m.isInSet(next.marks) &&
            (!next.isText || /\S/.test(next.text ?? ""))
          );
        });
      }

      let leading = trailing;
      trailing = "";
      // If whitespace has to be expelled from the node, adjust
      // leading and trailing accordingly.
      if (
        node &&
        node.isText &&
        marks.some((mark) => {
          const info = this.marks[mark.type.name]();
          return info && info.expelEnclosingWhitespace;
        })
      ) {
        const [, lead, inner, trail] = /^(\s*)([^]*?)(\s*)$/.exec(
          node.text ?? ""
        ) as RegExpExecArray;
        leading += lead;
        trailing = trail;
        if (lead || trail) {
          if (!inner) {
            // only whitespace: written before what follows, once the marks
            // which end at it are closed: `**a *b* ==c==**`, a `*b *` is not
            // read as emphasis
            const ended = active.findIndex((m) => !m.isInSet(marks));
            if (ended > -1) closeTo(ended, index);
            trailing = leading;
            return;
          }
          node = node.type.schema.text(inner, node.marks);
        }
      }

      // the mark whose content is not escaped, i.e. code, must be the
      // innermost one, e.g. a link of code: [`code`](url)
      const noEscIdx = marks.findIndex(
        (m) => this.marks[m.type.name]().escape === false
      );
      if (noEscIdx > -1 && noEscIdx < marks.length - 1) {
        marks = marks
          .slice(0, noEscIdx)
          .concat(marks.slice(noEscIdx + 1))
          .concat(marks[noEscIdx]);
      }

      const inner = marks.length ? marks[marks.length - 1] : undefined,
        noEsc = !!inner && this.marks[inner.type.name]().escape === false;
      const len = marks.length - (noEsc ? 1 : 0);

      // Try to reorder 'mixable' marks, such as em and strong, which
      // in Markdown may be opened and closed in different order, so
      // that order of the marks for the token matches the order in
      // active.
      outer: for (let i = 0; i < len; i++) {
        const mark = marks[i];
        if (!this.marks[mark.type.name]().mixable) {
          break;
        }
        for (let j = 0; j < active.length; j++) {
          const other = active[j];
          if (!this.marks[other.type.name]().mixable) {
            break;
          }
          if (mark.eq(other)) {
            if (i > j) {
              marks = marks
                .slice(0, j)
                .concat(mark)
                .concat(marks.slice(j, i))
                .concat(marks.slice(i + 1, len));
            } else if (j > i) {
              marks = marks
                .slice(0, i)
                .concat(marks.slice(i + 1, j))
                .concat(mark)
                .concat(marks.slice(j, len));
            }
            continue outer;
          }
        }
      }

      // Find the prefix of the mark set that didn't change
      let keep = 0;
      while (
        keep < Math.min(active.length, len) &&
        marks[keep].eq(active[keep])
      ) {
        ++keep;
      }

      // Close the marks that need to be closed
      closeTo(keep, index);

      // Output any previously expelled trailing whitespace outside the marks
      if (leading) {
        const tight = active.some(isTight);
        this.text(leading, undefined, { tight });
      }

      // Open the marks that need to be opened
      if (node) {
        while (active.length < len) {
          const add = marks[active.length];
          active.push(add);
          const open = this.markString(add, true, parent, index);
          if (open) {
            this.text(open, false);
          }
        }

        // Render the node. Special case code marks, since their content is not
        // escaped, apart from pipes in tables.
        if (noEsc && node.isText) {
          const code = node.text ?? "";
          const text = this.inTable ? code.replace(/\|/gi, "\\$&") : code;

          this.text(
            this.markString(inner, true, parent, index) +
              text +
              this.markString(inner, false, parent, index + 1),
            false
          );
        } else {
          this.render(node, parent, index);
        }
      }
    };
    parent.forEach(progress);
    progress(null, undefined, parent.childCount);
  }

  // Render a node's content as a list. `delim` should be the extra
  // indentation added to all lines except the first in an item,
  // `firstDelim` is a function going from an item index to a
  // delimiter for the first line of the item.
  renderList(node: Node, delim: string, firstDelim: (index: number) => string) {
    if (this.closed && this.closed.type === node.type) {
      this.flushClose(3);
    } else if (this.inTightList) {
      this.flushClose(1);
    }

    const isTight =
      typeof node.attrs.tight !== "undefined" ? node.attrs.tight : true;
    const prevTight = this.inTightList;
    const prevList = this.inList;
    this.inList = true;
    this.inTightList = isTight;
    node.forEach((child, _, i) => {
      if (i && isTight) {
        this.flushClose(1);
      }
      this.wrapBlock(delim, firstDelim(i), node, () =>
        this.render(child, node, i)
      );
    });
    this.inList = prevList;
    this.inTightList = prevTight;
  }

  renderTable(node: Node) {
    this.flushClose(1);

    let headerBuffer = "";
    const prevTable = this.inTable;
    this.inTable = true;

    // ensure there is an empty newline above all tables, in the block of the
    // table: the prefix of a blockquote, a list item...
    this.write();
    this.append("\n");

    // rows
    node.forEach((row, _, i) => {
      // cols
      row.forEach((cell, _, j) => {
        this.append(j === 0 ? `${this.delim}| ` : " | ");
        this.append(this.cellText(cell));

        if (i === 0) {
          if (cell.attrs.alignment === "center") {
            headerBuffer += "|:---:";
          } else if (cell.attrs.alignment === "left") {
            headerBuffer += "|:---";
          } else if (cell.attrs.alignment === "right") {
            headerBuffer += "|---:";
          } else {
            headerBuffer += "|----";
          }
        }
      });

      this.append(" |\n");

      if (headerBuffer) {
        this.append(`${this.delim}${headerBuffer}|\n`);
        headerBuffer = "";
      }
    });

    this.inTable = prevTable;
  }

  // The content of a cell, on one line: the row ends with it. The blocks and
  // the lines in it are apart by the break of `HardBreak`.
  private cellText(cell: Node): string {
    const { out, delim } = this;
    const blocks: string[] = [];
    this.delim = "";
    cell.forEach((node, _, i) => {
      this.out = "";
      this.blank = false;
      this.closed = false;
      this.render(node, cell, i);
      blocks.push(this.out);
    });
    this.out = out;
    this.blank = false;
    this.closed = false;
    this.delim = delim;
    // padding, so that empty cells take up the same space as headings.
    // TODO: Ideally we'd calc the longest cell length and use that
    // to pad all the others.
    if (blocks.every((text) => !text)) return "  ";
    return blocks
      .map((text) =>
        text.includes("\n")
          ? text.trim().replace(/\s*\n\s*/g, TABLE_BREAK)
          : text
      )
      .join(TABLE_BREAK);
  }

  // Escape the given string so that it can safely appear in Markdown
  // content. If `startOfLine` is true, also escape characters that
  // has special meaning only at the start of the line.
  // `around` tells whether other inline content (a link, bold text...) is
  // right before or after the string, so a `~` there may pair with one in it.
  // `offset` is where `str` starts in the text that `around` is of.
  esc(str = "", startOfLine = false, around: Around = {}, offset = 0) {
    const keep = footnoteBrackets(str, startOfLine);
    if (startOfLine && /> ?$/.test(this.delim)) {
      calloutBrackets(str, around).forEach((i) => keep.add(i));
    }
    str = str.replace(
      // `\` escapes only an ASCII punctuation, e.g. `\eqref` is as is;
      // escape it at the end too, as what follows is unknown here
      // `&amp;` as text is not an entity, `<br>`, `<!--` or `<a:b>` not a tag,
      // a comment or a link
      /\\(?=[!-/:-@[-`{-~]|\s|$)|[`*~[\]_=!#^{$]|&(?=#?\w+;)|<(?=!--|br\s*\/?>|[a-z][\w.+-]*[:@])/gi,
      (m, i) =>
        // read as markup only with another one
        (/[=!#^{$]/.test(m) && !around.paired?.has(offset + i)) ||
        (m === "<" &&
          str.startsWith("<!--", i) &&
          !around.paired?.has(offset + i) &&
          !str.includes("-->", i) &&
          !(
            this.closedBelow & COMMENT &&
            startOfLine &&
            !str.slice(0, i).trim()
          )) ||
        (m === "\\" && !around.tight && /^\s+\S/.test(str.slice(i + 1))) ||
        (m === "~" && !tildeMayPair(str, i, around)) ||
        // keep intra-word `_` as is, e.g. snake_case, it is not emphasis
        (m === "_" &&
          i > 0 &&
          i + 1 < str.length &&
          /[\p{L}\p{N}]/u.test(str[i - 1]) &&
          /[\p{L}\p{N}]/u.test(str[i + 1])) ||
        keep.has(i)
          ? m
          : "\\" + m
    );
    if (around.tight) str = str.replace(/\s/g, "\\ ");
    if (startOfLine) {
      // only what starts a block, not `-5`, `#tag`, `:)` or `3.14`
      str = str
        .replace(
          /^([ \t]{0,3})(>|[-+](?=\s|$)|-(?=[-:|\s]*$)|#(?=#{0,5}(?:\s|$)|[^#\s](?:[^#]*[^#\s])?#)|:(?=::|[-:|\s]*$))/,
          "$1\\$2"
        )
        .replace(/^([ \t]{0,3}\d+)([.)])(?=\s|$)/, "$1\\$2");
      if (this.closedBelow & MATH) {
        str = str.replace(/^([ \t]*)\$\$/, "$1\\$\\$");
      }
    }

    if (this.inTable) {
      str = str.replace(/\|/gi, "\\$&");
    }

    return str;
  }

  // Get the markdown string for a given opening or closing mark.
  markString(mark: Mark, open: boolean, parent: Node, index: number) {
    const info = this.marks[mark.type.name]();
    const value = open ? info.open : info.close;
    return typeof value === "string" ? value : value(this, mark, parent, index);
  }
}
