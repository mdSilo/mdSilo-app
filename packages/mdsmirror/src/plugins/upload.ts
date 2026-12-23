import { EditorState, Plugin } from "prosemirror-state";
import insertFiles, { Options } from "../core/commands/insertFiles";
import getDataTransferFiles from "../core/queries/getDataTransferFiles";

const isImage = (file: File) => file.type.startsWith("image/");

/** Where to put an image: after a block of code, it would be split */
const imagePos = (state: EditorState, pos: number) => {
  const $pos = state.doc.resolve(pos);
  return $pos.parent.type.spec.code ? $pos.after() : pos;
};

/** The images of the clipboard, read by the page itself */
const clipboardImages = async () => {
  const files: File[] = [];
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (!type) continue;
    const name = `image.${type.slice(6).replace(/\W.*/, "")}`;
    files.push(new File([await item.getType(type)], name, { type }));
  }
  return files;
};

/**
 * Upload the images pasted or dropped, if there is an `uploadFile`.
 * @param getOptions read on each paste and drop: the callbacks may change
 */
const uploadPlugin = (getOptions: () => Options) =>
  new Plugin({
    props: {
      handleDOMEvents: {
        paste(view, event: ClipboardEvent): boolean {
          const options = getOptions();
          const data = event.clipboardData;
          if (!view.editable || !options.uploadFile || !data) {
            return false;
          }

          // cells of a spreadsheet, text of a word processor: they come with a
          // picture of themselves, but are to paste as text. A copied image
          // has no text, a copied file no html
          if (data.getData("text/html") && data.getData("text/plain")) {
            return false;
          }

          const insert = (files: File[]) => {
            const { $from, $to, empty } = view.state.selection;
            // the code selected in a block stays: the image goes after it
            const isInCode =
              $from.parent.type.spec.code && $from.sameParent($to);
            if (!empty && !isInCode) {
              view.dispatch(view.state.tr.deleteSelection());
            }
            const pos = imagePos(view.state, view.state.selection.from);
            insertFiles(view, event, pos, files, options);
          };

          // WebKitGTK tells nothing of an image: it is pasted as if empty
          if (
            data.types?.length === 0 &&
            data.files.length === 0 &&
            typeof navigator.clipboard?.read === "function"
          ) {
            event.preventDefault();
            clipboardImages().then(
              (files) => {
                // may be read-only by now
                if (files.length && !view.isDestroyed && view.editable) {
                  insert(files);
                }
              },
              // empty, or not allowed to read it
              () => undefined
            );
            return true;
          }

          const files = Array.from(data.files).filter(isImage);
          if (files.length === 0) return false;

          insert(files);
          return true;
        },

        drop(view, event: DragEvent): boolean {
          const options = getOptions();
          // `dragging`: a node of the editor to move, an image has its file too
          if (!view.editable || !options.uploadFile || view.dragging) {
            return false;
          }

          const files = getDataTransferFiles(event).filter(isImage);
          if (files.length === 0) {
            return false;
          }

          // grab the position in the document for the cursor
          const result = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });

          if (result) {
            const pos = imagePos(view.state, result.pos);
            insertFiles(view, event, pos, files, options);
            return true;
          }

          return false;
        },
      },
    },
  });

export default uploadPlugin;
