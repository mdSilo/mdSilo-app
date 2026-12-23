import { NodeSpec, NodeType } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { isInTable } from "prosemirror-tables";
import { MarkdownSerializerState, TABLE_BREAK } from "../core/mdSerializer";
import breakRule from "../core/rules/breaks";
import { Dispatch } from "../types";
import Node from "./Node";

export default class HardBreak extends Node {
  get name() {
    return "br";
  }

  get schema(): NodeSpec {
    return {
      inline: true,
      group: "inline",
      selectable: false,
      parseDOM: [{ tag: "br" }],
      toDOM() {
        return ["br"];
      },
    };
  }

  get rulePlugins() {
    return [breakRule];
  }

  commands({ type }: { type: NodeType }) {
    return () => (state: EditorState, dispatch: Dispatch) => {
      dispatch(state.tr.replaceSelectionWith(type.create()).scrollIntoView());
      return true;
    };
  }

  keys({ type }: { type: NodeType }) {
    return {
      "Shift-Enter": (state: EditorState, dispatch: Dispatch) => {
        if (!isInTable(state)) {
          return false;
        }
        dispatch(state.tr.replaceSelectionWith(type.create()).scrollIntoView());
        return true;
      },
    };
  }

  toMarkdown(state: MarkdownSerializerState) {
    // read back by the rule of tables; the one of a paragraph, `\\` at the end
    // of a line, would split it, see the rule of breaks
    state.write(state.inTable ? TABLE_BREAK : "<br>");
  }

  parseMarkdown() {
    return { node: "br" };
  }
}
