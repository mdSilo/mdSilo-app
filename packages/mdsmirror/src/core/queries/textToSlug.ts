import { Node } from "prosemirror-model";
import slugify from "slugify";

// Slugify, and remove periods and HTML special characters from headings so
// that they are compatible with both url hashes AND dom ID's (querySelector
// does not like ID's that begin with a number or a period, for example).
export default function textToSlug(text: string, prefix = "h") {
  return `${prefix}-${slugify(text, {
    remove: /[!"#$%&'\.()*+,\/:;<=>?@\[\]\\^_`{|}~]/g,
    lower: true,
  })}`;
}

// by node: those not changed by an edit are the same objects
const slugs = new WeakMap<Node, string>();

/**
 * Unique ids of nodes, given in the order of the document, from the slugs of
 * their text: `slug`, then `slug-1`... The anchors in the editor and the lists
 * of headings and hashtags must agree on them. A node is always asked with
 * the same prefix.
 */
export function uniqueIds(prefix?: string) {
  const seen = new Map<string, number>();
  return (node: Node) => {
    let slug = slugs.get(node);
    if (slug === undefined) {
      slug = textToSlug(node.textContent, prefix);
      slugs.set(node, slug);
    }
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count > 0 ? `${slug}-${count}` : slug;
  };
}
