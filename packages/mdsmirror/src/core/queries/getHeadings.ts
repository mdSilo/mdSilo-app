import { Node } from "prosemirror-model";
import { uniqueIds } from "./textToSlug";

export type Heading = {
  title: string;
  level: number;
  id: string;
};

/**
 * Iterates through the document to find all of the headings and their level.
 *
 * @param doc Prosemirror document node
 * @returns Array<Heading>
 */
export function getHeadings(doc: Node) {
  const headings: Heading[] = [];
  const idOf = uniqueIds();

  doc.forEach((node) => {
    if (node.type.name === "heading") {
      headings.push({
        title: node.textContent,
        level: node.attrs.level,
        id: idOf(node),
      });
    }
  });
  return headings;
}
