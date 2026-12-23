import { wrappingInputRule } from "prosemirror-inputrules";
import { NodeSpec, NodeType, Node as ProsemirrorNode } from "prosemirror-model";
import toggleList from "../core/commands/toggleList";
import { MarkdownSerializerState } from "../core/mdSerializer";
import { boxOfItem } from "../lib/taskItem";
import Node from "./Node";

export default class CheckboxList extends Node {
  get name() {
    return "checkbox_list";
  }

  get schema(): NodeSpec {
    return {
      group: "block",
      content: "checkbox_item+",
      parseDOM: [
        {
          tag: `[class="${this.name}"]`,
          priority: 60,
        },
        {
          // of a web page: all its items are tasks
          tag: "ul",
          priority: 55,
          getAttrs: (dom: HTMLElement) => {
            const items = Array.from(dom.children).filter(
              (el) => el.tagName === "LI"
            );
            return items.length > 0 && items.every(boxOfItem) ? null : false;
          },
        },
      ],
      toDOM: () => ["ul", { class: this.name }, 0],
    };
  }

  keys({ type }: { type: NodeType }) {
    return {
      "Ctrl-7": toggleList(type),
    };
  }

  commands({ type }: { type: NodeType }) {
    return () => toggleList(type);
  }

  inputRules({ type }: { type: NodeType }) {
    return [wrappingInputRule(/^-?\s*(\[\])\s$/i, type)];
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    state.renderList(node, "  ", () => "- ");
  }

  parseMarkdown() {
    return { block: "checkbox_list" };
  }
}
