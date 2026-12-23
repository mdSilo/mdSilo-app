import type { Token } from "markdown-it";
import { InputRule } from "prosemirror-inputrules";
import { NodeSpec, NodeType, Node as ProsemirrorNode } from "prosemirror-model";
import { EditorState, TextSelection, Transaction } from "prosemirror-state";
import { MarkdownSerializerState } from "../core/mdSerializer";
import { Dispatch } from "../types";
import Node from "./Node";

/**
 * Put the cursor after the rule just inserted, in a new paragraph if there is
 * no text to go on with: the rule would be selected, and replaced by typing.
 */
function cursorAfterRule(tr: Transaction, type: NodeType): Transaction {
  let end = -1;
  const map = tr.mapping.maps[tr.mapping.maps.length - 1];
  map?.forEach((_from, _to, newFrom, newTo) => {
    tr.doc.nodesBetween(newFrom, newTo, (node, pos) => {
      if (node.type === type) end = pos + node.nodeSize;
    });
  });
  if (end < 0) return tr;

  const next = tr.doc.resolve(end).nodeAfter;
  if (!next || next.isAtom) {
    tr.insert(end, type.schema.nodes.paragraph.create());
  }
  return tr.setSelection(TextSelection.near(tr.doc.resolve(end), 1));
}

export default class HorizontalRule extends Node {
  get name() {
    return "hr";
  }

  get schema(): NodeSpec {
    return {
      attrs: {
        markup: {
          default: "---",
        },
      },
      group: "block",
      parseDOM: [{ tag: "hr" }],
      toDOM: (node) => {
        return [
          "hr",
          { class: node.attrs.markup === "***" ? "page-break" : "" },
        ];
      },
    };
  }

  commands({ type }: { type: NodeType }) {
    return (attrs: Record<string, any>) =>
      (state: EditorState, dispatch: Dispatch) => {
        const tr = state.tr.replaceSelectionWith(type.create(attrs));
        dispatch(cursorAfterRule(tr, type).scrollIntoView());
        return true;
      };
  }

  keys({ type }: { type: NodeType }) {
    return {
      // Mod-shift--
      "Mod-_": (state: EditorState, dispatch: Dispatch) => {
        const tr = state.tr.replaceSelectionWith(type.create());
        dispatch(cursorAfterRule(tr, type).scrollIntoView());
        return true;
      },
    };
  }

  inputRules({ type }: { type: NodeType }) {
    return [
      new InputRule(
        /^(?:---|___\s|\*\*\*\s)$/,
        (state, match, start, end) => {
          const { tr } = state;

          if (match[0]) {
            const markup = match[0].trim();
            tr.replaceWith(start - 1, end, type.create({ markup }));
            cursorAfterRule(tr, type);
          }

          return tr;
        },
        { inCodeMark: false }
      ),
    ];
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    // a line at a time, each with the prefix of the block it is in
    state.write("\n");
    state.write(node.attrs.markup);
    state.closeBlock(node);
  }

  parseMarkdown() {
    return {
      node: "hr",
      getAttrs: (tok: Token) => ({
        markup: tok.markup,
      }),
    };
  }
}
