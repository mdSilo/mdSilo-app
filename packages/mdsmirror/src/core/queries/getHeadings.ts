import { Node } from "prosemirror-model";
import { uniqueIds } from "./textToSlug";

export type Heading = {
  title: string;
  level: number;
  id: string;
};

/**
 * Iterates through the document to find the headings at the top level, not in
 * a quote or a list, and their level. The ids are those of the anchors.
 *
 * @param doc Prosemirror document node
 * @returns Array<Heading>
 */
export function getHeadings(doc: Node) {
  const headings: Heading[] = [];
  const idOf = uniqueIds();

  doc.descendants((node, _pos, parent) => {
    if (node.type.name === "heading") {
      // one in a quote, a list... has an anchor too: its id is taken
      const id = idOf(node);
      if (parent === doc) {
        headings.push({
          title: node.textContent,
          level: node.attrs.level,
          id,
        });
      }
    }
    return !node.isTextblock;
  });
  return headings;
}
