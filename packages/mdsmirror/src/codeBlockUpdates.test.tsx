import * as React from "react";
import { act, render } from "@testing-library/react";
import MsEditor, { Props } from "./index";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: async (id: string) => ({ svg: `<svg id="${id}"></svg>` }),
  },
}));

// jsdom does not scroll
Element.prototype.scrollIntoView = vi.fn();

const JS = "```javascript\nconst a = 1;\n```";
const MERMAID = "```mermaid\ngraph TD; A-->B;\n```";

// longer than the deferred highlighting and drawing
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

const setup = async (props: Partial<Props>) => {
  const ref = React.createRef<MsEditor>();
  const { rerender } = render(<MsEditor ref={ref} {...props} />);
  await settle();
  const ed = ref.current as MsEditor;
  return {
    ed,
    setValue: async (value: string) => {
      rerender(<MsEditor ref={ref} {...props} value={value} />);
      await settle();
    },
    count: (selector: string) => ed.view.dom.querySelectorAll(selector).length,
  };
};

describe("code blocks", () => {
  test("are highlighted and drawn again after the value is replaced", async () => {
    const { count, setValue } = await setup({ value: `${JS}\n\n${MERMAID}` });
    expect(count(".token.keyword")).toBe(1);
    expect(count(".mermaid-diagram-wrapper svg")).toBe(1);

    await setValue(`other\n\n${JS}\n\n${JS}\n\n${MERMAID}`);
    expect(count(".token.keyword")).toBe(2);
    expect(count(".mermaid-diagram-wrapper svg")).toBe(1);
  });

  test("inserted away from the cursor are highlighted", async () => {
    const { ed, count } = await setup({ value: "text" });
    await act(async () => {
      expect(ed.insertMarkdown(JS)).toBe(true);
    });
    await settle();
    expect(count(".token.keyword")).toBe(1);
  });

  test("have no highlighting left once their language is unset", async () => {
    const { ed, count } = await setup({ value: `text\n\n${JS}` });
    let at = -1;
    ed.view.state.doc.forEach((node, pos) => {
      if (node.type.name === "code_block") at = pos;
    });
    await act(async () => {
      ed.view.dispatch(
        ed.view.state.tr.setNodeMarkup(at, undefined, { language: "none" })
      );
    });
    expect(count(".token")).toBe(0);
  });
});

describe("list items", () => {
  test("hovering them does not update the editor", async () => {
    const { ed } = await setup({ value: "- one\n- two" });
    const dispatch = vi.spyOn(ed.view, "dispatch");
    const updates = vi.spyOn(ed, "forceUpdate");
    act(() => {
      ed.view.dom.querySelectorAll("li").forEach((li) => {
        li.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        li.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      });
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(updates).not.toHaveBeenCalled();
  });
});
