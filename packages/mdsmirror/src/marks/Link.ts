import type { Token } from "markdown-it";
import { toggleMark } from "prosemirror-commands";
import { InputRule } from "prosemirror-inputrules";
import { MarkdownSerializerState } from "prosemirror-markdown";
import { MarkSpec, MarkType, Node, Mark as PmMark } from "prosemirror-model";
import { EditorState, Plugin, TextSelection } from "prosemirror-state";
import getMarkRange from "../core/queries/getMarkRange";
import { Dispatch } from "../types";
import Mark from "./Mark";

const UNSAFE_SCHEME = /^\s*(javascript|vbscript|data):/i;

export function isSafeHref(href: string | null | undefined): boolean {
  if (!href) return true;
  // Strip ASCII control characters and whitespace before scheme check

  const normalized = href.replace(/[\u0000-\u0020]+/g, "");
  return !UNSAFE_SCHEME.test(normalized);
}

const LINK_INPUT_REGEX = /\[([^[]+)]\((\S+)\)$/;

/**
 * Whether the text `parent.child(index)` is all of a link, and its address: it
 * is written as `<url>`. Not next to more of the link, with other marks.
 */
export function isUrlText(parent: Node, index: number) {
  const node = parent.child(index);
  const link = node.marks[node.marks.length - 1];
  if (
    link?.type.name !== "link" ||
    link.attrs.title ||
    !/^\w+:/.test(link.attrs.href) ||
    node.text !== link.attrs.href
  ) {
    return false;
  }
  return [parent.maybeChild(index - 1), parent.maybeChild(index + 1)].every(
    (beside) => !beside || !link.isInSet(beside.marks)
  );
}

export default class Link extends Mark {
  get name() {
    return "link";
  }

  get schema(): MarkSpec {
    return {
      attrs: {
        href: {
          default: "",
        },
        title: {
          default: null,
        },
      },
      inclusive: false,
      parseDOM: [
        {
          tag: "a[href]",
          getAttrs: (dom: HTMLElement) => {
            const raw = dom.getAttribute("href") || "";
            return {
              href: isSafeHref(raw) ? raw : "",
              title: dom.getAttribute("title") || null,
            };
          },
        },
      ],
      toDOM: (node) => {
        const href = isSafeHref(node.attrs.href) ? node.attrs.href : "";
        return [
          "a",
          {
            ...node.attrs,
            ...(href ? { href } : { href: undefined }),
            rel: "noopener noreferrer nofollow",
          },
          0,
        ];
      },
    };
  }

  inputRules({ type }: { type: MarkType }) {
    return [
      new InputRule(
        LINK_INPUT_REGEX,
        (state, match, start, end) => {
          const [, alt, href] = match;
          // left as typed
          if (!isSafeHref(href)) return null;

          return state.tr
            .replaceWith(start, end, this.editor.schema.text(alt))
            .addMark(start, start + alt.length, type.create({ href }));
        },
        { inCodeMark: false }
      ),
    ];
  }

  commands({ type }: { type: MarkType }) {
    // https://github.com/ProseMirror/prosemirror-commands/blob/6fda4b50a13df239db73395c16eef5a1d2795609/src/commands.js#L524
    return ({ href } = { href: "" }) => toggleMark(type, { href });
  }

  keys({ type }: { type: MarkType }) {
    return {
      "Mod-k": (state: EditorState, dispatch: Dispatch) => {
        if (state.selection.empty) {
          this.options.onKeyboardShortcut();
          return true;
        }

        return toggleMark(type, { href: "" })(state, dispatch);
      },
    };
  }

  get plugins() {
    const plugin: Plugin = new Plugin({
      props: {
        decorations: (state) => plugin.getState(state),
        // a link of a character or so: the click puts the caret at an edge
        // of it, out of the link (not inclusive), and the link toolbar does
        // not show. The link selected instead, to show it
        handleClick: (view, pos, event) => {
          if (
            !view.editable ||
            !(event.target instanceof Element) ||
            !event.target.closest("a")
          ) {
            return false;
          }
          const type = view.state.schema.marks.link;
          const $pos = view.state.doc.resolve(pos);
          if (type.isInSet($pos.marks())) {
            return false;
          }
          const { nodeAfter, nodeBefore } = $pos;
          const $start =
            nodeAfter && type.isInSet(nodeAfter.marks)
              ? $pos
              : nodeBefore && type.isInSet(nodeBefore.marks)
                ? view.state.doc.resolve(pos - nodeBefore.nodeSize)
                : undefined;
          const range = getMarkRange($start, type);
          if (!range) {
            return false;
          }
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(view.state.doc, range.from, range.to)
            )
          );
          return true;
        },
        handleDOMEvents: {
          mouseover: (view, event: MouseEvent) => {
            if (
              event.target instanceof HTMLAnchorElement &&
              !event.target.className.includes("ProseMirror-widget") &&
              (!view.editable || (view.editable && !view.hasFocus()))
            ) {
              if (this.options.onHoverLink) {
                return this.options.onHoverLink(event);
              }
            }
            return false;
          },
          mousedown: (view, event: MouseEvent) => {
            if (!(event.target instanceof HTMLAnchorElement)) {
              return false;
            }

            if (event.target.matches(".component-attachment *")) {
              return false;
            }

            // clicking a link while editing should show the link toolbar,
            // clicking in read-only will navigate
            if (!view.editable || (view.editable && !view.hasFocus())) {
              return true;
            }

            return false;
          },
          click: (view, event) => {
            const anchor =
              event.target instanceof Element
                ? event.target.closest("a")
                : null;
            if (!anchor) {
              return false;
            }

            if (anchor.closest(".component-attachment")) {
              return false;
            }

            // Never allow native browser navigation inside the editor WebView
            event.preventDefault();
            const href = anchor.getAttribute("href") || "";
            if (
              href &&
              isSafeHref(href) &&
              (!view.editable ||
                !view.hasFocus() ||
                event.metaKey ||
                event.ctrlKey)
            ) {
              this.editor.props.onOpenLink?.(href);
              return true;
            }

            return false;
          },
        },
      },
    });

    return [plugin];
  }

  toMarkdown() {
    return {
      open(
        _state: MarkdownSerializerState,
        _mark: PmMark,
        parent: Node,
        index: number
      ) {
        return isUrlText(parent, index) ? "<" : "[";
      },
      close(
        _state: MarkdownSerializerState,
        mark: PmMark,
        parent: Node,
        index: number
      ) {
        return isUrlText(parent, index - 1)
          ? ">"
          : "](" +
              escapeHref(mark.attrs.href) +
              (mark.attrs.title ? " " + quoteTitle(mark.attrs.title) : "") +
              ")";
      },
    };
  }

  parseMarkdown() {
    return {
      mark: "link",
      getAttrs: (tok: Token) => ({
        href: tok.attrGet("href"),
        title: tok.attrGet("title") || null,
      }),
    };
  }
}

/**
 * Make the href safe as a Markdown link destination.
 *
 * Markdown escapes such as `\*` are not needed in a destination and
 * make the raw text differ from the href, so only what would end or break
 * the destination is encoded/escaped.
 */
export function escapeHref(href = "") {
  let out = href
    .replace(/\\/g, "\\\\")
    .replace(/[\s<>]/g, (c) => encodeURIComponent(c));
  let depth = 0;
  for (const c of out) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) break;
  }
  if (depth !== 0) {
    out = out.replace(/[()]/g, "\\$&");
  }
  return out;
}

/** A title of a link or an image, as written after its address */
export function quoteTitle(title: string) {
  // an empty line would end the paragraph
  const text = title.replace(/\s*\n\s*/g, " ").replace(/[\\"]/g, "\\$&");
  return `"${text}"`;
}
