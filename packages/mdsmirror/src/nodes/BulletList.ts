import type { Token } from "markdown-it";
import { wrappingInputRule } from "prosemirror-inputrules";
import {
  NodeType,
  NodeSpec,
  Node as ProsemirrorModel,
} from "prosemirror-model";
import toggleList from "../core/commands/toggleList";
import { MarkdownSerializerState } from "../core/mdSerializer";
import Node from "./Node";

export default class BulletList extends Node {
  get name() {
    return "bullet_list";
  }

  get schema(): NodeSpec {
    return {
      attrs: {
        // the list marker: `-`, `*` or `+`, keep it on save
        bullet: {
          default: "-",
        },
      },
      // tasks among them too: `- a` `- [ ] b`
      content: "(list_item | checkbox_item)+",
      group: "block",
      parseDOM: [{ tag: "ul" }],
      toDOM: () => ["ul", 0],
    };
  }

  commands({ type }: { type: NodeType }) {
    return () => toggleList(type);
  }

  keys({ type }: { type: NodeType }) {
    return {
      "Ctrl-8": toggleList(type),
    };
  }

  inputRules({ type }: { type: NodeType }) {
    return [
      wrappingInputRule(/^\s*([-+*])\s$/, type, (match) => ({
        bullet: match[1],
      })),
    ];
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorModel) {
    state.renderList(node, "  ", () => (node.attrs.bullet || "-") + " ");
  }

  parseMarkdown() {
    return {
      block: "bullet_list",
      getAttrs: (tok: Token) => ({
        bullet: ["-", "*", "+"].includes(tok.markup) ? tok.markup : "-",
      }),
    };
  }
}
