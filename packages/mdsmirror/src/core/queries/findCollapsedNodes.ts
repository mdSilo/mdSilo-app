import { Node } from "prosemirror-model";
import { NodeWithPos } from "prosemirror-utils";

/** The blocks under the folded headings of the document */
export default function findCollapsedNodes(doc: Node): NodeWithPos[] {
  const nodes: NodeWithPos[] = [];
  // the level of the folded heading we are under
  let collapsedLevel: number | undefined;

  doc.descendants((node, pos) => {
    if (!node.isBlock) return false;

    if (
      node.type.name === "heading" &&
      (!collapsedLevel || node.attrs.level <= collapsedLevel)
    ) {
      collapsedLevel = node.attrs.collapsed ? node.attrs.level : undefined;
    } else if (collapsedLevel) {
      nodes.push({ node, pos });
    }
    // no blocks in inline content
    return !node.isTextblock;
  });

  return nodes;
}
