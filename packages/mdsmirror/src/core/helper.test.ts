import { EditorState } from "prosemirror-state";
import { parser } from "../server";
import { chainTransactions } from "./helper";

test("a chained command does all its commands each time it runs", () => {
  let state = EditorState.create({ doc: parser.parse("text") });
  const insert =
    (text: string) =>
    (s: EditorState, dispatch?: (tr: typeof s.tr) => void) => {
      dispatch?.(s.tr.insertText(text, 1));
      return true;
    };
  const command = chainTransactions(insert("a"), insert("b"));
  const run = () =>
    command(state, (tr) => {
      state = state.apply(tr);
    });

  expect(run()).toBe(true);
  expect(state.doc.textContent).toBe("batext");
  expect(run()).toBe(true);
  expect(state.doc.textContent).toBe("babatext");
});
