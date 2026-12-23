import { Node as ProsemirrorNode, NodeSpec } from "prosemirror-model";
import { MarkdownSerializerState, textAround } from "../core/mdSerializer";
import { isUrlText } from "../marks/Link";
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
    // `<url>` has no escapes: a backslash would be of the url
    const isUrl = !!parent && index !== undefined && isUrlText(parent, index);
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
