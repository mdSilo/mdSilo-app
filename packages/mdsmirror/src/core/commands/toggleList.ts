import { Fragment, Node, NodeType } from "prosemirror-model";
import { wrapInList } from "prosemirror-schema-list";
import { EditorState, TextSelection } from "prosemirror-state";
import { findParentNode } from "prosemirror-utils";
import clearNodes from "./clearNodes";
import liftItem from "./liftItem";
import { chainTransactions } from "../helper";
import isList from "../queries/isList";
import { Dispatch } from "../../types";

/**
 * Put the items `from` to `to` of a list in one of the other type, between the
 * items before and after. All is kept where it is: what is in the items, the
 * list or the quote which the list is in.
 */
function changeItems(
  state: EditorState,
  list: { pos: number; node: Node },
  [from, to]: [number, number],
  listType: NodeType
) {
  const { tr, schema, selection } = state;
  const { node, pos } = list;
  const itemType =
    listType === schema.nodes.checkbox_list
      ? schema.nodes.checkbox_item
      : schema.nodes.list_item;
  const before: Node[] = [];
  const changed: Node[] = [];
  const after: Node[] = [];
  node.forEach((item, _, i) => {
    if (i < from) before.push(item);
    else if (i > to) after.push(item);
    // a task among them is done still
    else if (item.type === itemType) changed.push(item);
    else changed.push(itemType.create(null, item.content, item.marks));
  });
  const lists = [
    ...(before.length ? [node.copy(Fragment.from(before))] : []),
    listType.create(null, changed),
    ...(after.length ? [node.copy(Fragment.from(after))] : []),
  ];
  tr.replaceWith(pos, pos + node.nodeSize, lists);
  // the end of the list before and the start of the new one
  const moved = before.length ? 2 : 0;
  return tr.setSelection(
    TextSelection.between(
      tr.doc.resolve(selection.anchor + moved),
      tr.doc.resolve(selection.head + moved)
    )
  );
}

export default function toggleList(listType: NodeType) {
  return (state: EditorState, dispatch?: Dispatch) => {
    const { schema, selection } = state;
    const { $from, $to } = selection;
    const range = $from.blockRange($to);
    const { tr } = state;

    if (!range) {
      return false;
    }

    const parentList = findParentNode((node) => isList(node, schema))(
      selection
    );

    if (range.depth >= 1 && parentList && range.depth - parentList.depth <= 1) {
      if (parentList.node.type === listType) {
        return liftItem(schema)(state, dispatch);
      }

      if (
        // of tasks only: made plain items below, not a list of tasks still
        parentList.node.type !== schema.nodes.checkbox_list &&
        listType.validContent(parentList.node.content)
      ) {
        tr.setNodeMarkup(parentList.pos, listType);

        if (dispatch) {
          dispatch(tr);
        }

        return true;
      }

      // the text of an item, or several items: wrapped as they are, they would
      // go into the item before, as the lists may have the same items
      const { depth } = parentList;
      if (
        range.depth === depth ||
        (range.depth === depth + 1 && range.startIndex === 0)
      ) {
        dispatch?.(
          changeItems(
            state,
            parentList,
            [$from.index(depth), $to.index(depth)],
            listType
          ).scrollIntoView()
        );
        return true;
      }
    }

    const canWrapInList = wrapInList(listType)(state);

    if (canWrapInList) {
      return wrapInList(listType)(state, dispatch);
    }

    return chainTransactions(clearNodes(), wrapInList(listType))(
      state,
      dispatch
    );
  };
}
