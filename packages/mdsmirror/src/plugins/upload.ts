import { Plugin } from "prosemirror-state";
import insertFiles, { Options } from "../core/commands/insertFiles";
import getDataTransferFiles from "../core/queries/getDataTransferFiles";

const isImage = (file: File) => file.type.startsWith("image/");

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

          const files = Array.from(data.files).filter(isImage);
          if (files.length === 0) return false;

          if (!view.state.selection.empty) {
            view.dispatch(view.state.tr.deleteSelection());
          }

          insertFiles(view, event, view.state.selection.from, files, options);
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
            insertFiles(view, event, result.pos, files, options);
            return true;
          }

          return false;
        },
      },
    },
  });

export default uploadPlugin;
