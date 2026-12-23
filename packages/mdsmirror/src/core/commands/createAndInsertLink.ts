import { Node } from "prosemirror-model";
import { EditorView } from "prosemirror-view";
import { baseDictionary } from "../../dictionary";
import { ToastType } from "../../types";

function findPlaceholderLink(doc: Node, href: string) {
  let result: { pos: number; node: Node } | undefined;

  doc.descendants((node, pos) => {
    if (result) return false;
    if (node.type.name === "text") {
      for (const mark of node.marks) {
        if (mark.type.name === "link" && mark.attrs.href === href) {
          result = { node, pos };
          return false;
        }
      }
    }
    return true;
  });

  return result;
}

const createAndInsertLink = async function (
  view: EditorView,
  title: string,
  href: string,
  options: {
    dictionary: typeof baseDictionary;
    onCreateLink: (title: string) => Promise<string>;
    onShowToast?: (message: string, code: string) => void;
  }
) {
  const { dispatch, state } = view;
  const { onCreateLink, onShowToast } = options;

  try {
    const url = await onCreateLink(title);
    if (view.isDestroyed) return;
    const result = findPlaceholderLink(view.state.doc, href);

    if (!result) {
      return;
    }

    dispatch(
      view.state.tr
        .removeMark(
          result.pos,
          result.pos + result.node.nodeSize,
          state.schema.marks.link
        )
        .addMark(
          result.pos,
          result.pos + result.node.nodeSize,
          state.schema.marks.link.create({ href: url })
        )
    );
  } catch (err) {
    if (view.isDestroyed) return;
    const result = findPlaceholderLink(view.state.doc, href);
    if (!result) {
      return;
    }

    dispatch(
      view.state.tr.removeMark(
        result.pos,
        result.pos + result.node.nodeSize,
        state.schema.marks.link
      )
    );

    // let the user know
    if (onShowToast) {
      onShowToast(options.dictionary.createLinkError, ToastType.Error);
    }
  }
};

export default createAndInsertLink;
