import type { Token } from "markdown-it";
import { NodeSpec, Node as ProsemirrorNode, Schema } from "prosemirror-model";
import { sinkListItem } from "prosemirror-schema-list";
import { Command } from "prosemirror-state";
import { MarkdownSerializerState } from "../core/mdSerializer";
import liftItem from "../core/commands/liftItem";
import splitItem from "../core/commands/splitItem";
import itemTypes from "../core/queries/itemTypes";
import checkboxRule from "../core/rules/checkboxes";
import { boxOfItem } from "../lib/taskItem";
import Node from "./Node";

export default class CheckboxItem extends Node {
  get name() {
    return "checkbox_item";
  }

  get schema(): NodeSpec {
    return {
      attrs: {
        checked: {
          default: false,
        },
      },
      content: "paragraph block*",
      defining: true,
      draggable: true,
      parseDOM: [
        {
          tag: `li[data-type="${this.name}"]`,
          priority: 60,
          getAttrs: (dom: HTMLLIElement) => ({
            checked: dom.className.includes("checked"),
          }),
        },
        {
          // of a web page, e.g. GitHub
          tag: "li",
          priority: 55,
          getAttrs: (dom: HTMLLIElement) => {
            const box = boxOfItem(dom);
            return box ? { checked: box.checked } : false;
          },
        },
      ],
      toDOM: (node) => {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.tabIndex = -1;
        input.className = "checkbox";
        input.setAttribute("role", "checkbox");
        input.setAttribute(
          "aria-label",
          node.attrs.checked
            ? "Mark task as incomplete"
            : "Mark task as complete"
        );
        input.addEventListener("change", this.handleChange);

        if (node.attrs.checked) {
          input.checked = true;
        }

        return [
          "li",
          {
            "data-type": this.name,
            class: node.attrs.checked ? "checked" : undefined,
          },
          [
            "span",
            {
              contentEditable: "false",
            },
            input,
          ],
          ["div", 0],
        ];
      },
    };
  }

  get rulePlugins() {
    return [checkboxRule];
  }

  handleChange = (event: any) => {
    const { view } = this.editor;
    const { doc, tr } = view.state;
    const item = event.target.closest("li");
    if (!item || !view.dom.contains(item)) return;
    // by the element, not by where it is: a table below may be drawn over it
    const pos = view.posAtDOM(item, 0) - 1;

    if (doc.nodeAt(pos)?.type.name === this.name) {
      view.dispatch(
        tr.setNodeMarkup(pos, undefined, { checked: event.target.checked })
      );
    }
  };

  keys({ schema }: { schema: Schema }): Record<string, Command> {
    const types = itemTypes(schema);
    return {
      Enter: splitItem(schema),
      Tab: sinkListItem(types),
      "Shift-Tab": liftItem(schema),
      "Mod-]": sinkListItem(types), // level down
      "Mod-[": liftItem(schema), // level up
    };
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    state.write(node.attrs.checked ? "[x] " : "[ ] ");
    state.renderContent(node);
  }

  parseMarkdown() {
    return {
      block: "checkbox_item",
      getAttrs: (tok: Token) => ({
        checked: tok.attrGet("checked") ? true : undefined,
      }),
    };
  }
}
