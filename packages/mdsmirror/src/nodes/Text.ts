import { Node as ProsemirrorNode, NodeSpec } from "prosemirror-model";
import { MarkdownSerializerState, textAround } from "../core/mdSerializer";
import { isPlainURL } from "../marks/Link";
import Node from "./Node";

export default class Text extends Node {
  get name() {
    return "text";
  }

  get schema(): NodeSpec {
    return {
      group: "inline",
    };
  }

  toMarkdown(
    state: MarkdownSerializerState,
    node: ProsemirrorNode,
    parent?: ProsemirrorNode,
    index?: number
  ) {
    const link = node.marks.find((mark) => mark.type.name === "link");
    // `<url>` has no escapes: a backslash would be of the url
    const isUrl =
      !!link &&
      !!parent &&
      index !== undefined &&
      isPlainURL(link, parent, index, 1);
    state.text(
      node.text || "",
      isUrl ? false : undefined,
      textAround(parent, index),
      // the whitespace at its ends may be moved out of its marks
      parent && index !== undefined
        ? parent.child(index).text?.indexOf(node.text ?? "")
        : 0
    );
  }
}
