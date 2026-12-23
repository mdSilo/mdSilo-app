import { Schema } from "prosemirror-model";
import { splitListItem } from "prosemirror-schema-list";
import { Command } from "prosemirror-state";
import itemTypes from "../queries/itemTypes";

/**
 * Enter in an item of a list: a new one of the same kind. A new task is to do,
 * also after a done one. At the start of a text the new, empty item is the one
 * before it: the text stays as done as it was.
 */
export default function splitItem(schema: Schema): Command {
  const types = itemTypes(schema);
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    const atStart =
      empty &&
      $from.parentOffset === 0 &&
      $from.parent.content.size > 0 &&
      $from.depth > 1 &&
      $from.index(-1) === 0;
    if (!atStart) {
      return splitListItem(types, { checked: false })(state, dispatch);
    }
    return splitListItem(types)(
      state,
      dispatch &&
        ((tr) => {
          const pos = $from.before(-1);
          if ($from.node(-1).attrs.checked) {
            tr.setNodeMarkup(pos, undefined, { checked: false });
          }
          dispatch(tr);
        })
    );
  };
}
