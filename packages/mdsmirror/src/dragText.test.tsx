import { act } from "@testing-library/react";
import { EditorView } from "prosemirror-view";
import { renderEditor, select } from "./testUtils";

const drag = (view: EditorView, type: string, init: object = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const data: Record<string, string> = {};
  Object.assign(event, {
    clientX: 0,
    clientY: 0,
    dataTransfer: {
      files: [],
      types: [],
      clearData: () => undefined,
      setData: (t: string, v: string) => (data[t] = v),
      getData: (t: string) => data[t] ?? "",
    },
    ...init,
  });
  view.dom.dispatchEvent(event);
};

const run = async (init: object = {}, meanwhile?: (v: EditorView) => void) => {
  const { ed, view } = renderEditor({ value: "one two\n\nlast" });
  const at = (pos: number) =>
    vi
      .spyOn(view, "posAtCoords")
      .mockReturnValue({ pos, inside: -1, affinity: 0 } as never);
  await act(async () => {
    select(view, 1, 5); // "one "
    at(2);
    drag(view, "dragstart");
    // as WebKitGTK does
    select(view, 1);
    meanwhile?.(view);
    at(view.state.doc.content.size - 1);
    drag(view, "drop", init);
  });
  return ed.text().trim();
};

describe("text dragged in the note", () => {
  test("is moved, though the selection is lost as the drag starts", async () => {
    expect(await run()).toBe("two\n\nlastone");
  });
  test("is copied with the key for it", async () => {
    expect(await run({ ctrlKey: true, altKey: true })).toBe(
      "one two\n\nlastone"
    );
  });
  test("nothing else is deleted if the note changed meanwhile", async () => {
    expect(
      await run({}, (v) => v.dispatch(v.state.tr.insertText("X", 1)))
    ).toBe("Xone two\n\nlastone");
  });
});
