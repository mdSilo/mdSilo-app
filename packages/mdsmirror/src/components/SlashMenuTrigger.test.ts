import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { baseDictionary } from "../dictionary";
import { schema } from "../server";
import SlashMenuTrigger from "./SlashMenuTrigger";

const setup = () => {
  const onClose = vi.fn();
  const { plugins } = new SlashMenuTrigger({
    dictionary: baseDictionary,
    onOpen: vi.fn(),
    onClose,
  });
  const doc = schema.node("doc", null, [schema.node("paragraph")]);
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({ doc, plugins }),
  });
  return { view, onClose };
};

describe("SlashMenuTrigger", () => {
  test("closes once the slash is deleted, with no key pressed", () => {
    const { view, onClose } = setup();
    view.dispatch(view.state.tr.insertText("/h"));
    view.dispatch(view.state.tr.delete(2, 3));
    expect(onClose).not.toHaveBeenCalled();
    view.dispatch(view.state.tr.delete(1, 2));
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("leaves a menu open with no slash, as by the + button", () => {
    const { view, onClose } = setup();
    view.dispatch(view.state.tr.insertText("a"));
    expect(onClose).not.toHaveBeenCalled();
  });
});
