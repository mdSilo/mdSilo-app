import { Node } from "prosemirror-model";

export type CodeBlock = { node: Node; pos: number };

const cache = new WeakMap<Node, CodeBlock[]>();

/**
 * The blocks of code of a document, in order. Kept by document: the
 * highlighting and each kind of diagram ask for them on every edit.
 */
export default function findCodeBlocks(doc: Node): readonly CodeBlock[] {
  let blocks = cache.get(doc);
  if (!blocks) {
    const found: CodeBlock[] = [];
    doc.descendants((node, pos) => {
      if (node.type.spec.code) found.push({ node, pos });
      // no blocks in inline content
      return !node.isTextblock;
    });
    blocks = found;
    cache.set(doc, blocks);
  }
  return blocks;
}

/** Whether both have the same nodes in the same order, wherever they are */
export function sameNodes(
  a: readonly CodeBlock[],
  b: readonly CodeBlock[]
): boolean {
  return a.length === b.length && a.every(({ node }, i) => node === b[i].node);
}
