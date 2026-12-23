import { act } from "@testing-library/react";
import { EditorView } from "prosemirror-view";
import { getTasks } from "./core/queries/getTasks";
import { renderEditor, select, typeText } from "./testUtils";

/** The cursor at the end of a text */
const cursorAfter = (view: EditorView, text: string) => {
  let pos = -1;
  view.state.doc.descendants((node, at) => {
    if (node.isText && node.text === text) pos = at + node.nodeSize;
  });
  expect(pos).toBeGreaterThan(0);
  select(view, pos);
};
const press = (view: EditorView, key: string, init: KeyboardEventInit = {}) =>
  view.someProp("handleKeyDown", (f) =>
    f(view, new KeyboardEvent("keydown", { key, ...init }))
  );

describe("lists of plain items and tasks", () => {
  // the whole list was lost: not shown, and gone from the file on saving
  test.each([
    ["a task after an item", "- one\n- [ ] task"],
    ["an item after a task", "- [ ] task\n- one"],
    ["several", "- one\n- two\n- [x] t\n- [ ] u\n- three"],
    ["with another marker", "* one\n* [x] task"],
    ["numbered", "1. one\n2. [ ] task\n3. [x] done"],
    ["numbered tasks only", "1. [ ] a\n2. [x] b"],
    ["in a quote", "> - one\n> - [ ] task"],
    ["in an item", "- a\n  - one\n  - [ ] task"],
    ["in a task", "- [ ] a\n  - one\n  - [x] t"],
    ["in a numbered item", "1. a\n   - [ ] t\n   - one"],
    ["tasks in a task among items", "- a\n- [ ] b\n  - [ ] c\n  - [x] d"],
  ])("are kept: %s", async (_, md) => {
    const { ed, view } = renderEditor({ value: `p\n\n${md}\n\nz` });
    await act(async () => {
      select(view, view.state.doc.content.size - 1);
      typeText(view, "Q");
    });
    expect(ed.text().trim()).toBe(`p\n\n${md}\n\nzQ`);
  });

  test("a list of tasks only is still one", () => {
    const { view } = renderEditor({ value: "- [ ] a\n- [x] b\n  - c" });
    expect(view.state.doc.toString()).toBe(
      'doc(checkbox_list(checkbox_item(paragraph("a")), checkbox_item(paragraph("b"), bullet_list(list_item(paragraph("c"))))))'
    );
  });

  test("a task without text is a task", () => {
    const { ed, view } = renderEditor({ value: "- [ ] a\n- [ ] \n- [x]" });
    expect(view.state.doc.firstChild?.type.name).toBe("checkbox_list");
    expect(view.state.doc.firstChild?.childCount).toBe(3);
    expect(ed.text().trim()).toBe("- [ ] a\n- [ ] \n- [x]");
  });

  test("a new item is as the one before", async () => {
    const { ed, view } = renderEditor({ value: "- one\n- [ ] task" });
    await act(async () => {
      cursorAfter(view, "task");
      press(view, "Enter");
      typeText(view, "t2");
      cursorAfter(view, "one");
      press(view, "Enter");
      typeText(view, "o2");
    });
    expect(ed.text().trim()).toBe("- one\n- o2\n- [ ] task\n- [ ] t2");
  });

  test.each([
    ["at the end of a done one", "- [x] done", 4, "- [x] done\n- [ ] N"],
    ["in the middle", "- [x] done", 2, "- [x] do\n- [ ] Nne"],
    ["among plain items", "- a\n- [x] done", 4, "- a\n- [x] done\n- [ ] N"],
    ["numbered", "1. [x] done", 4, "1. [x] done\n2. [ ] N"],
    // the new one is before: the text is still done
    ["at the start", "- [x] done", 0, "- [ ] \n- [x] Ndone"],
  ])("a new task is not done: %s", async (_, md, offset, expected) => {
    const { ed, view } = renderEditor({ value: md });
    await act(async () => {
      cursorAfter(view, "done");
      select(view, view.state.selection.from - 4 + offset);
      press(view, "Enter");
      typeText(view, "N");
    });
    expect(ed.text().trim()).toBe(expected);
  });

  test("Tab and Shift-Tab move a task under an item, and back", async () => {
    const { ed, view } = renderEditor({ value: "- one\n- [ ] task" });
    await act(async () => {
      cursorAfter(view, "task");
      press(view, "Tab");
    });
    expect(ed.text().trim()).toBe("- one\n  - [ ] task");
    await act(async () => {
      press(view, "Tab", { shiftKey: true });
    });
    expect(ed.text().trim()).toBe("- one\n- [ ] task");
  });

  test("the box of a task marks this task only", async () => {
    const { ed, view } = renderEditor({
      value: "1. one\n2. [ ] a\n3. [ ] b",
    });
    const input = view.dom.querySelectorAll("input")[1];
    await act(async () => {
      input.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(ed.text().trim()).toBe("1. one\n2. [ ] a\n3. [x] b");
  });

  test("the kind of a list is changed", async () => {
    const run = async (value: string, command: string) => {
      const { ed, view } = renderEditor({ value });
      await act(async () => {
        cursorAfter(view, "a");
        ed.commands[command]();
      });
      return ed.text().trim();
    };
    expect(await run("- a\n- [ ] b", "ordered_list")).toBe("1. a\n2. [ ] b");
    // tasks made plain items: as before, not kept as tasks
    expect(await run("- [ ] a", "bullet_list")).toBe("- a");
    expect(await run("- a", "checkbox_list")).toBe("- [ ] a");
    expect(await run("- a", "bullet_list")).toBe("a");
  });

  test("all the tasks are found", () => {
    const { view } = renderEditor({
      value: "- one\n- [ ] a\n\n1. [x] b\n2. two",
    });
    expect(getTasks(view.state.doc)).toEqual([
      { text: "a", completed: false },
      { text: "b", completed: true },
    ]);
  });
});

describe("callouts", () => {
  test.each([
    "> [!note]\n> text",
    "> [!note] Title\n> text",
    "> [!tip]- Folded\n> text",
    "- a\n\n  > [!note]\n  > text",
    "> > [!note]\n> > text",
  ])("the type is not escaped: %j", async (md) => {
    const { ed, view } = renderEditor({ value: `${md}\n\nz` });
    await act(async () => {
      select(view, view.state.doc.content.size - 1);
      typeText(view, "Q");
    });
    expect(ed.text().trim()).toBe(`${md}\n\nzQ`);
  });

  test("other brackets are, in a quote or not", async () => {
    const { ed, view } = renderEditor({ value: "" });
    await act(async () => typeText(view, "[!note] a"));
    expect(ed.text().trim()).toBe("\\[!note\\] a");
    const quote = renderEditor({ value: "> \\[!a\\](b) \\[c\\]" });
    expect(quote.ed.text().trim()).toBe("> \\[!a\\](b) \\[c\\]");
  });
});

describe("the type of a list changed at an item", () => {
  const toggled = async (md: string, text: string, key: string) => {
    const { ed, view } = renderEditor({ value: md });
    await act(async () => {
      cursorAfter(view, text);
      press(view, key, { ctrlKey: true });
      typeText(view, "Q");
    });
    return ed.text().trim();
  };

  // it went into the item before
  test.each([
    ["- [ ] a\n- [ ] b", "8", "- [ ] a\n\n- bQ"],
    ["- a\n- b", "7", "- a\n\n- [ ] bQ"],
    ["1. a\n2. b", "7", "1. a\n\n- [ ] bQ"],
    ["- a\n- b\n  - c", "7", "- a\n\n- [ ] bQ\n  - c"],
    ["> - a\n> - b", "7", "> - a\n>\n> - [ ] bQ"],
    ["- x\n  - a\n  - b\n- y", "7", "- x\n  - a\n  - [ ] bQ\n- y"],
  ])("%j by Ctrl-%s", async (md, key, expected) => {
    expect(await toggled(md, "b", key)).toBe(expected);
  });

  test("several items: a task is done still", async () => {
    const { ed, view } = renderEditor({ value: "- a\n- [x] b\n- [ ] c\n- d" });
    await act(async () => {
      cursorAfter(view, "c");
      const to = view.state.selection.from;
      cursorAfter(view, "a");
      select(view, view.state.selection.from, to);
      press(view, "7", { ctrlKey: true });
    });
    expect(ed.text().trim()).toBe("- [ ] a\n- [x] b\n- [ ] c\n\n- d");
  });

  test("the whole list, between bullets and numbers", async () => {
    expect(await toggled("- a\n- b", "b", "9")).toBe("1. a\n2. bQ");
  });
});

test.each([
  ["Shift-Tab", "Tab", { shiftKey: true }],
  ["Ctrl-8", "8", { ctrlKey: true }],
])("an item in a task is lifted by %s", async (_, key, init) => {
  const { ed, view } = renderEditor({ value: "- [ ] a\n- [x] b\n  - c" });
  await act(async () => {
    cursorAfter(view, "c");
    press(view, key, init);
    typeText(view, "Q");
  });
  expect(ed.text().trim()).toBe("- [ ] a\n- [x] b\n- cQ");
});
