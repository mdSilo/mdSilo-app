import { Fragment, Node } from "prosemirror-model";
import { Plugin } from "prosemirror-state";

/** The same content, the math in it as written in Markdown */
function withDelimiters(content: Fragment): Fragment {
  const nodes: Node[] = [];
  content.forEach((node) => {
    const { schema } = node.type;
    const tex = node.textContent;
    if (node.type.name === "math_inline") {
      if (tex) nodes.push(schema.text(`$${tex}$`));
    } else if (node.type.name === "math_display") {
      nodes.push(node.copy(Fragment.from(schema.text(`$$\n${tex}\n$$`))));
    } else {
      nodes.push(node.isText ? node : node.copy(withDelimiters(node.content)));
    }
  });
  return Fragment.from(nodes);
}

/**
 * Copied as plain text, math keeps its delimiters: `$x^2$`, not `x^2`. All
 * the rest is as ProseMirror does it.
 */
export const mathCopyPlugin = new Plugin({
  props: {
    clipboardTextSerializer: ({ content }) => {
      const text = withDelimiters(content);
      return text.textBetween(0, text.size, "\n\n");
    },
  },
});
