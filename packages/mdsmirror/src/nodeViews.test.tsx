import * as React from "react";
import { act, render } from "@testing-library/react";
import { Selection } from "prosemirror-state";
import MsEditor, { Props } from "./index";

const Probe = ({ isEditable }: { isEditable: boolean }) => (
  <div data-testid="embed">{isEditable ? "editable" : "read only"}</div>
);
const embeds = [
  {
    title: "Probe",
    matcher: (href: string) => href.startsWith("https://probe.test/"),
    component: Probe,
  },
] as unknown as Props["embeds"];

const MD = [
  "[a.pdf 12](./a.pdf)",
  "[Title|info|](https://mdsilo.com/item/1)",
  "[https://probe.test/a](https://probe.test/a)",
  "text",
].join("\n\n");

// jsdom does not scroll
Element.prototype.scrollIntoView = vi.fn();

const setup = async (props: Partial<Props> = {}) => {
  const ref = React.createRef<MsEditor>();
  const element = (more: Partial<Props> = {}) => (
    <MsEditor
      ref={ref}
      defaultValue={MD}
      embeds={embeds}
      {...props}
      {...more}
    />
  );
  const result = render(element());
  // the nodes are React roots of their own
  await act(async () => undefined);
  const ed = ref.current as MsEditor;
  return {
    ed,
    unmount: result.unmount,
    set: (more: Partial<Props>) =>
      act(async () => result.rerender(element(more))),
    embed: () => ed.view.dom.querySelector("[data-testid=embed]")?.textContent,
  };
};

describe("nodes drawn by React", () => {
  test("follow the theme", async () => {
    const { ed, set } = await setup({ theme: { text: "red" } });
    const colors = () =>
      [".attachment-link", ".itemcard b"].map(
        (selector) =>
          getComputedStyle(ed.view.dom.querySelector(selector) as Element).color
      );
    expect(colors()).toEqual(["rgb(255, 0, 0)", "rgb(255, 0, 0)"]);
    await set({ theme: { text: "blue" } });
    expect(colors()).toEqual(["rgb(0, 0, 255)", "rgb(0, 0, 255)"]);
  });

  test("follow whether the editor is read only", async () => {
    const { embed, set } = await setup();
    expect(embed()).toBe("editable");
    await set({ readOnly: true });
    expect(embed()).toBe("read only");
    await set({ readOnly: false });
    expect(embed()).toBe("editable");
  });

  test("are not drawn again by an edit elsewhere", async () => {
    const theme = { text: "red" };
    const { ed, set } = await setup({ theme });
    // in the text: the node selected at first is drawn as such
    await act(async () => {
      const { tr, doc } = ed.view.state;
      ed.view.dispatch(tr.setSelection(Selection.atEnd(doc)));
    });
    const views = [...ed.componentViews];
    const draws = views.map((view) => vi.spyOn(view, "renderElement"));
    await act(async () => {
      const { tr, doc } = ed.view.state;
      ed.view.dispatch(tr.insertText("x", doc.content.size - 1));
    });
    await set({ theme, placeholder: "more" });
    draws.forEach((draw) => expect(draw).not.toHaveBeenCalled());
  });

  test("are forgotten once removed", async () => {
    const { ed, unmount } = await setup();
    expect(ed.componentViews.size).toBe(3);
    await act(async () => {
      const { tr, doc } = ed.view.state;
      ed.view.dispatch(tr.delete(0, doc.content.size));
    });
    expect(ed.componentViews.size).toBe(0);

    await act(async () => ed.insertMarkdown(MD));
    expect(ed.componentViews.size).toBe(3);
    unmount();
    expect(ed.componentViews.size).toBe(0);
  });
});

test("follow the props they are drawn with, and call the last callback", async () => {
  const first = vi.fn();
  const last = vi.fn();
  const { ed, embed, set } = await setup({ onClickAttachment: first });
  expect(embed()).toBe("editable");
  await set({ embedsDisabled: true, onClickAttachment: last });
  expect(embed()).toBeUndefined();
  const file = ed.view.dom.querySelector<HTMLElement>(".attachment-link")!;
  // read from the Markdown
  expect(file.textContent).toContain("12 Bytes");
  await act(async () => file.click());
  expect(first).not.toHaveBeenCalled();
  expect(last).toHaveBeenCalledWith("./a.pdf");
});

test("an unsafe address is not in the page", async () => {
  const { ed } = await setup();
  const { attachment, itemcard } = ed.schema.nodes;
  const href = "javascript:alert(1)";
  await act(async () => {
    ed.view.dispatch(
      ed.view.state.tr.insert(0, [
        attachment.create({ href, title: "a", size: NaN }),
        itemcard.create({ href, title: "t", cover: "", info: "" }),
      ])
    );
  });
  expect(ed.view.dom.querySelectorAll(".attachment-link")).toHaveLength(2);
  expect(ed.view.dom.innerHTML).not.toContain("javascript:");
  expect(ed.text()).not.toContain("NaN");
});
