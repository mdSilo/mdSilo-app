import { act } from "@testing-library/react";
import { Slice } from "prosemirror-model";
import { EditorView } from "prosemirror-view";
import { describe, expect, test } from "vitest";
import { renderEditor, select, typeText } from "./testUtils";

const paste = (view: EditorView, text: string) => {
  const event = {
    clipboardData: {
      getData: (type: string) => (type === "text/plain" ? text : ""),
    },
    preventDefault: () => undefined,
  } as unknown as ClipboardEvent;
  view.someProp("handlePaste", (f) =>
    f.call(undefined as never, view, event, Slice.empty)
  );
};

describe("links with an alias in a table", () => {
  test.each([
    ["[[Note|alias]]", "[alias](Note)"],
    ["{{Book|alias}}", "[alias](book:Book)"],
    ["[[Note\\|alias]]", "[alias](Note)"],
  ])("%s stays in its cell", (link, saved) => {
    const { ed } = renderEditor({
      value: `| a | b |\n|---|---|\n| see ${link} | z |\n| ${link} | ${link} |\n`,
    });
    const text = ed.serializer.serialize(ed.view.state.doc).trim();
    expect(text.split("\n").slice(2)).toEqual([
      `| see ${saved} | z |`,
      `| ${saved} | ${saved} |`,
    ]);
  });

  test("in the first row, in code, and pipes that are of no link", () => {
    const { ed } = renderEditor({
      value: "| [[N\\|x]] [[N|y]] | `[[a|b]]` |\n|---|---|\n| [[a | b |\n",
    });
    const cells: string[] = [];
    ed.view.state.doc.descendants((node) => {
      if (node.type.name === "paragraph" && node.textContent)
        cells.push(node.textContent);
    });
    expect(cells).toEqual(["x y", "[[a|b]]", "[[a", "b"]);
  });
});

describe("a rule", () => {
  test.each(["---", "*** ", "___ "])(
    "%s at the end: typing goes on after it",
    async (rule) => {
      const { ed, view } = renderEditor({ value: "a" });
      await act(async () => {
        select(view, 2);
        view.dispatch(view.state.tr.split(2));
        typeText(view, `${rule}b`);
      });
      expect(ed.text().trim()).toBe(`a\n\n\n${rule.trim()}\n\nb`);
    }
  );

  test("by the menu, at the end and before an image or a text", async () => {
    const { ed, view } = renderEditor({ value: "" });
    await act(async () => {
      select(view, 1);
      ed.commands.hr();
      typeText(view, "b");
    });
    expect(ed.text().trim()).toBe("---\n\nb");
    await act(async () => {
      select(view, view.state.doc.child(0).nodeSize + 1);
      ed.commands.hr();
      typeText(view, "c");
    });
    expect(ed.text()).toContain("cb");
    expect(ed.text().match(/---/g)).toHaveLength(2);
  });

  test("before another rule: neither is lost", async () => {
    const { ed, view } = renderEditor({ value: "a\n\n---\n\nz" });
    await act(async () => {
      select(view, 2);
      view.dispatch(view.state.tr.split(2));
      typeText(view, "---b");
    });
    expect(ed.text().trim()).toBe("a\n\n\n---\n\nb\n\n\n---\n\nz");
  });
});

describe("a text pasted joins the one at the cursor", () => {
  test.each([
    ["word", "abwordcd"],
    [" two words ", "ab two words cd"],
    ["中文", "ab中文cd"],
    ["**b**", "ab**b**cd"],
    ["l1\nl2", "abl1\nl2cd"],
    // the other blocks are kept whole
    ["x\n\n# T", "abx\n\n# T\n\ncd"],
    ["- a\n- b", "ab\n\n- a\n- b\n\ncd"],
  ])("%j", async (text, expected) => {
    const { ed, view } = renderEditor({ value: "abcd" });
    await act(async () => {
      select(view, 3);
      paste(view, text);
    });
    expect(ed.text().trim()).toBe(expected);
  });

  test("two paragraphs: the first and the last are joined", async () => {
    const { ed, view } = renderEditor({ value: "abcd" });
    await act(async () => {
      select(view, 3);
      paste(view, "l1\n\nl2");
    });
    expect(view.state.doc.firstChild?.textContent).toBe("abl1");
    expect(ed.text().trim()).toBe("abl1\n\nl2cd");
  });

  test("the cursor is after it, and a selection is replaced", async () => {
    const { ed, view } = renderEditor({ value: "- abcd" });
    await act(async () => {
      select(view, 4, 6);
      paste(view, "X Y");
      typeText(view, "!");
    });
    expect(ed.text().trim()).toBe("- aX Y!d");
  });
});
