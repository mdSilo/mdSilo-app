import * as React from "react";
import { render, act } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import MsEditor from "./index";
import { renderEditor, select, typeText } from "./testUtils";

const setup = (value: string) => {
  const ref = React.createRef<MsEditor>();
  render(<MsEditor ref={ref} value={value} />);
  const ed = ref.current as MsEditor;
  return { ed, view: ed.view };
};

describe("typing in the editor", () => {
  test("typing <!-- text --> makes an inline comment", async () => {
    const { ed, view } = setup("a");
    await act(async () => {
      view.focus();
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))
      );
    });
    await act(async () => {
      typeText(view, " <!-- note -->");
    });
    const para = view.state.doc.child(0);
    expect(para.child(1).text).toBe(" note ");
    expect(para.child(1).marks[0].type.name).toBe("comment_inline");
    expect(ed.text()).toBe("a <!-- note -->");
  });

  test("-> is still an arrow", async () => {
    const { view } = setup("a");
    await act(async () => {
      view.focus();
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))
      );
      typeText(view, " ->");
    });
    // https://github.com/mdSilo/mdSilo-app/issues/402
    expect(view.state.doc.child(0).type.name).toBe("paragraph");
    expect(view.state.doc.textContent).toBe("a →");
  });

  test("the comment command makes a comment block", async () => {
    const { ed, view } = setup("my note");
    await act(async () => {
      view.focus();
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 2))
      );
      ed.commands.comment();
    });
    expect(view.state.doc.child(0).type.name).toBe("comment");
    // the trailing node is an empty paragraph
    expect(ed.text().trim()).toBe("<!--my note-->");
  });
});

describe("input rules", () => {
  // the markdown after typing the text at the end of the first block
  const typed = async (value: string, text: string) => {
    const { ed, view } = renderEditor({ value });
    await act(async () => {
      view.focus();
      select(view, view.state.doc.child(0).nodeSize - 1);
      typeText(view, text);
    });
    return { md: ed.text().trim(), doc: view.state.doc };
  };

  test.each([
    ["a", " $x+1$", "a $x+1$"],
    // typing after two prices used to take them as math, again and again
    ["a $5, HK$6", " or", "a $5, HK$6 or"],
    ["a", " $ x $ b", "a $ x $ b"],
  ])("math: %s%s", async (value, text, expected) => {
    expect((await typed(value, text)).md).toBe(expected);
  });

  test("a formula is a node", async () => {
    const { doc } = await typed("a", " $x$");
    expect(doc.child(0).lastChild?.type.name).toBe("math_inline");
  });

  test("inline code is as typed", async () => {
    const { ed, view } = renderEditor({ value: "`code`" });
    const text = ` "a" -> b... $x$ [[c]]`;
    await act(async () => {
      view.focus();
      select(view, 3);
      typeText(view, text);
    });
    expect(ed.text().trim()).toBe(`\`co${text}de\``);
  });

  test.each(["[a](https://x)", "$$ ", "--- "])(
    "%j in inline code is as typed",
    async (text) => {
      const { ed, view } = renderEditor({ value: "`c`" });
      await act(async () => {
        view.focus();
        select(view, 1, 2);
        typeText(view, "c");
        select(view, 1);
        view.dispatch(
          view.state.tr.setStoredMarks([
            view.state.schema.marks.code_inline.create(),
          ])
        );
        typeText(view, text);
      });
      expect(view.state.doc.childCount).toBeLessThanOrEqual(2);
      expect(view.state.doc.firstChild?.textContent).toBe(`${text}c`);
      expect(ed.text()).toContain("`");
    }
  );

  test("a hashtag is a word of its own, or closed by #", async () => {
    const tags = async (text: string) => {
      const { doc } = await typed("a", text);
      const found: string[] = [];
      doc.descendants((node) => {
        if (node.marks.some((mark) => mark.type.name === "hashtag")) {
          found.push(node.textContent);
        }
      });
      return { found, text: doc.child(0).textContent };
    };
    expect((await tags(" #tag#")).found).toEqual(["tag"]);
    expect((await tags(" #tag b")).found).toHaveLength(1);
    // the `#` used to be lost
    expect(await tags(" b.com/#part c")).toEqual({
      found: [],
      text: "a b.com/#part c",
    });
    expect((await tags(" #x|")).found).toEqual([]);
  });

  test("a link of an unsafe address is left as typed", async () => {
    const { doc } = await typed("a", " [b](javascript:c) d");
    expect(doc.child(0).textContent).toBe("a [b](javascript:c) d");
    const link = await typed("a", " [b](https://c.d) e");
    expect(link.md).toBe("a [b](https://c.d) e");
  });
});
