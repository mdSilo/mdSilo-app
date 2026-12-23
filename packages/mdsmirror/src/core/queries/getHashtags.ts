import { Node } from "prosemirror-model";
import { uniqueIds } from "./textToSlug";

export type HashTag = {
  title: string;
  id: string;
};

/**
 * Iterates through the document to find all hashtags.
 *
 * @param doc Prosemirror document node
 * @returns Array<Hashtag>
 */
export function getHashtags(doc: Node) {
  const hashtags: HashTag[] = [];
  const idOf = uniqueIds("t");

  doc.descendants((node) => {
    if (node.marks.some((mark) => mark.type.name === "hashtag")) {
      hashtags.push({ title: node.textContent, id: idOf(node) });
    }
    return !node.isInline;
  });
  return hashtags;
}
