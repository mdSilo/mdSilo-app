import { act } from "@testing-library/react";
import { EditorView } from "prosemirror-view";
import { renderEditor } from "./testUtils";

const setup = (value: string) => {
  const { view } = renderEditor({ value });
  // jsdom has no layout
  vi.spyOn(view, "posAtCoords").mockReturnValue({
    pos: 1,
    inside: -1,
    affinity: 0,
  });
  return view;
};

const mousedown = (view: EditorView, selector: string) => {
  const event = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  view.dom.querySelector(selector)!.dispatchEvent(event);
  return event;
};

describe("a mousedown in the editor", () => {
  // the list of a <select> does not open if the default is prevented
  test.each([
    ["the languages of a code block", "select", "```js\nconst a = 1;\n```"],
    ["the styles of a notice", "select", ":::tip\nhello\n:::"],
    ["the box of a task", "input", "- [ ] task"],
  ])("on %s is not for the editor", (_, selector, value) => {
    const view = setup(value);
    expect(mousedown(view, selector).defaultPrevented).toBe(false);
    expect(view.posAtCoords).not.toHaveBeenCalled();
    expect(view.hasFocus()).toBe(false);
  });

  test("on text focuses the editor without scrolling", () => {
    const view = setup("text");
    const scroller = view.dom.parentElement as HTMLElement;
    scroller.scrollTop = 300;
    // as WebKit does, to the selection before
    view.dom.addEventListener("focus", () => (scroller.scrollTop = 0));
    mousedown(view, "p");
    expect(view.hasFocus()).toBe(true);
    expect(scroller.scrollTop).toBe(300);
  });
});

test("in the caption of an image, being edited", async () => {
  const view = setup("![cap](https://a.b/c.png)");
  await act(async () => undefined);
  const caption = view.dom.querySelector<HTMLElement>(".caption")!;
  caption.focus();
  expect(document.activeElement).toBe(caption);
  expect(mousedown(view, ".caption").defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(caption);
});

test("on the buttons of a code block", () => {
  const view = setup("```js\nconst a = 1;\n```");
  expect(mousedown(view, ".code-block button").defaultPrevented).toBe(false);
  expect(view.posAtCoords).not.toHaveBeenCalled();
});
