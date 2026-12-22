/*---------------------------------------------------------
 *  After the plugin of prosemirror-math
 *  Author: Benjamin R. Bray
 *  License: MIT (see LICENSE in project root for details)
 *--------------------------------------------------------*/

import { Node } from "prosemirror-model";
import { NodeSelection, Plugin, Selection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

function selectedMath(doc: Node, selection: Selection): DecorationSet {
  // a node selected is being edited, if it is math
  if (selection.empty || selection instanceof NodeSelection) {
    return DecorationSet.empty;
  }
  const decorations: Decoration[] = [];
  // several ranges: the cells of a table
  for (const { $from, $to } of selection.ranges) {
    doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.type.name.startsWith("math_")) return true;
      const end = pos + node.nodeSize;
      if (pos >= $from.pos && end <= $to.pos) {
        decorations.push(Decoration.node(pos, end, { class: "math-select" }));
      }
      return false;
    });
  }
  return DecorationSet.create(doc, decorations);
}

/**
 * Shows the math in the selection as selected: by itself, KaTeX has a box
 * around each character instead.
 */
export const mathSelectPlugin: Plugin<DecorationSet> = new Plugin({
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, decorations) =>
      tr.selectionSet || tr.docChanged
        ? selectedMath(tr.doc, tr.selection)
        : decorations,
  },
  props: {
    decorations: (state) => mathSelectPlugin.getState(state),
  },
});
