import { Plugin, Selection } from "prosemirror-state";
import { Node } from "prosemirror-model";
import Extension from "../core/Extension";

/**
 * Text dragged in a note is moved: on the drop the editor deletes what is
 * selected. But WebKitGTK empties the selection as the drag starts, so the text
 * stayed where it was too. What was selected at the start is deleted instead.
 */
export default class DragText extends Extension {
  get name() {
    return "drag-text";
  }

  get plugins() {
    let dragged: { selection: Selection; doc: Node } | undefined;
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            // before the editor's own, which makes `view.dragging`
            dragstart: (view) => {
              const { selection, doc } = view.state;
              dragged = selection.empty ? undefined : { selection, doc };
              return false;
            },
            dragend: () => {
              dragged = undefined;
              return false;
            },
          },
          handleDrop: (view, _event, _slice, moved) => {
            const from = dragged;
            dragged = undefined;
            // `node`: what the editor deletes, if not what is selected
            const dragging = view.dragging as {
              node?: { replace: Selection["replace"] };
            } | null;
            if (
              moved &&
              from &&
              dragging &&
              !dragging.node &&
              // changed meanwhile, by a reload: what to delete is not known
              from.doc.eq(view.state.doc)
            ) {
              dragging.node = from.selection;
            }
            return false;
          },
        },
      }),
    ];
  }
}
