import { Schema } from "prosemirror-model";
import { liftListItem } from "prosemirror-schema-list";
import { Command, EditorState } from "prosemirror-state";
import itemTypes from "../queries/itemTypes";

/**
 * Lift the item of a list to the list outside. A plain item in a list of tasks
 * only can not be one of them: that list is made one of both first.
 */
export default function liftItem(schema: Schema): Command {
  const types = itemTypes(schema);
  const lift = liftListItem(types);
  return (state, dispatch) => {
    if (lift(state, dispatch)) return true;

    const { $from, $to } = state.selection;
    const range = $from.blockRange(
      $to,
      (node) => !!node.firstChild && types.includes(node.firstChild.type)
    );
    if (!range || range.depth < 2) return false;
    const outer = range.depth - 2;
    if ($from.node(outer).type !== schema.nodes.checkbox_list) return false;

    const { tr } = state;
    tr.setNodeMarkup($from.before(outer), schema.nodes.bullet_list);
    return lift(
      EditorState.create({ doc: tr.doc, selection: tr.selection }),
      dispatch &&
        ((lifted) => {
          lifted.steps.forEach((step) => tr.step(step));
          dispatch(tr.scrollIntoView());
        })
    );
  };
}
