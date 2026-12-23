import * as React from "react";
import { act, render } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import MsEditor, { Props } from "./index";

/** An editor on the page, for the tests */
export const renderEditor = (props: Partial<Props> = {}) => {
  const ref = React.createRef<MsEditor>();
  const element = (more: Partial<Props> = {}) => (
    <MsEditor ref={ref} {...props} {...more} />
  );
  const { rerender } = render(element());
  const ed = ref.current as MsEditor;
  return {
    ed,
    view: ed.view,
    update: (more: Partial<Props>) =>
      act(async () => rerender(element({ ...more }))),
  };
};

/** Type the text char by char, as the key bindings and input rules see it */
export const typeText = (view: EditorView, text: string) => {
  for (const ch of text) {
    const key = new KeyboardEvent("keydown", { key: ch });
    if (view.someProp("handleKeyDown", (f) => f(view, key))) {
      continue;
    }
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(ch, from, to);
    if (
      !view.someProp("handleTextInput", (f) => f(view, from, to, ch, insert))
    ) {
      view.dispatch(insert());
    }
  }
};

export const select = (view: EditorView, from: number, to = from) =>
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to))
  );

/** Paste the data, by its type; whether the editor took it */
export const paste = (view: EditorView, data: Record<string, string>) => {
  const event = Object.assign(new Event("paste", { cancelable: true }), {
    clipboardData: { files: [], getData: (type: string) => data[type] ?? "" },
  });
  return (
    !!view.someProp("handlePaste", (f) =>
      f(view, event as unknown as ClipboardEvent, null as never, false)
    ) ||
    !!view.someProp("handleDOMEvents", (h) =>
      h.paste?.call(undefined as never, view, event as never)
    )
  );
};
