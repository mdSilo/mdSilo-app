import { act } from "@testing-library/react";
import { DOMParser as PmDOMParser } from "prosemirror-model";
import { NodeSelection } from "prosemirror-state";
import { domToMarkdown, parser, schema, serializer } from "./server";
import { renderEditor, typeText } from "./testUtils";

// jsdom does not scroll
Element.prototype.scrollIntoView = vi.fn();

const roundTrip = (md: string) => serializer.serialize(parser.parse(md));

describe("marked words with a space between, in another mark", () => {
  test.each([
    "**x *y* ==v== z**",
    "**x *y* __v__ z**",
    "**x ~~y~~ *v* z**",
    "*x **y** ==v== z*",
    "==x *y* **v** z==",
    "**x *y* *v* z**",
    "**x *y* [v](https://e.com) z**",
    "**x *y***",
  ])("are kept: %s", (md) => {
    expect(roundTrip(md)).toBe(md);
  });

  test("every pair of marks in a third reads as the same text", () => {
    const wrap: Record<string, (text: string) => string> = {
      strong: (text) => `**${text}**`,
      em: (text) => `*${text}*`,
      underline: (text) => `__${text}__`,
      strikethrough: (text) => `~~${text}~~`,
      mark: (text) => `==${text}==`,
      link: (text) => `[${text}](https://e.com)`,
    };
    const marksOf = (md: string) => {
      const found: Record<string, string[]> = {};
      parser.parse(md).descendants((node) => {
        // where the spaces are does not matter
        for (const word of node.text?.split(/\s+/).filter(Boolean) ?? []) {
          found[word] = node.marks.map((mark) => mark.type.name).sort();
        }
      });
      return found;
    };
    const names = Object.keys(wrap);
    for (const a of names) {
      for (const b of names) {
        for (const c of names) {
          if (a === b || a === c) continue;
          const md = wrap[a](`x ${wrap[b]("y")} ${wrap[c]("v")} z`);
          expect(marksOf(roundTrip(md)), md).toEqual(marksOf(md));
        }
      }
    }
  });
});

describe("a formula inserted by the menu", () => {
  test("is open, to type in it", async () => {
    const { ed, view } = renderEditor({ value: "a" });
    await act(async () => {
      ed.focusAtEnd();
      ed.commands.math_inline();
    });
    const { selection } = view.state;
    expect(selection).toBeInstanceOf(NodeSelection);
    expect((selection as NodeSelection).node.type.name).toBe("math_inline");
  });
});

describe("a link to a file on its own line", () => {
  const edited = async (value: string) => {
    const { ed, view } = renderEditor({ value });
    await act(async () => {
      ed.focusAtEnd();
      typeText(view, "Z");
    });
    return { md: ed.text().trim(), first: view.state.doc.firstChild };
  };

  test.each([
    "[f.pdf](./assets/f.pdf)",
    "[my report](./assets/r.pdf)",
    // with its size, as written when attached
    "[f.pdf 1200](./assets/f.pdf)",
    "[f.pdf 0](./assets/f.pdf)",
  ])("keeps its text: %s", async (link) => {
    const { md, first } = await edited(`${link}\n\nend`);
    expect(first?.type.name).toBe("attachment");
    expect(md).toBe(`${link}\n\nendZ`);
  });
});

describe("tasks of a web page", () => {
  const markdownOf = (html: string) =>
    domToMarkdown(
      new DOMParser().parseFromString(html, "text/html").body
    ).trim();
  const box = (more = "") => `<input type="checkbox" ${more}>`;

  test.each([
    [
      "of GitHub",
      `<ul class="contains-task-list"><li class="task-list-item">${box("checked disabled")} done</li><li class="task-list-item">${box("disabled")} todo</li></ul>`,
      "- [x] done\n- [ ] todo",
    ],
    [
      "in a paragraph or a label",
      `<ul><li><p>${box("checked")} a</p></li><li><label>${box()} b</label></li></ul>`,
      "- [x] a\n- [ ] b",
    ],
    [
      "among plain items",
      `<ul><li>a</li><li>${box()} b</li></ul>`,
      "- a\n- [ ] b",
    ],
    [
      "in a plain item",
      `<ul><li>a<ul><li>${box("checked")} b</li></ul></li></ul>`,
      "- a\n  - [x] b",
    ],
    [
      "not a box after the text",
      `<ul><li>a ${box("checked")}</li></ul>`,
      "- a",
    ],
  ])("%s", (_, html, md) => {
    expect(markdownOf(html)).toBe(md);
  });

  test("a list of tasks only is a list of tasks", () => {
    const html = `<ul><li>${box("checked")} a</li><li>${box()} b</li></ul>`;
    const { body } = new DOMParser().parseFromString(html, "text/html");
    const doc = PmDOMParser.fromSchema(schema).parse(body);
    expect(doc.toString()).toContain(
      'checkbox_list(checkbox_item(paragraph("a")), checkbox_item(paragraph("b")))'
    );
  });
});

describe("the language shown of a code block", () => {
  test.each([
    ["js", "JavaScript"],
    ["javascript", "JavaScript"],
    ["TS", "TypeScript"],
    ["toml", "toml"],
    ["", "None"],
  ])("%s", (language, label) => {
    const { ed, view } = renderEditor({
      value: `\`\`\`${language}\nx\n\`\`\``,
    });
    const select = view.dom.querySelector<HTMLSelectElement>(
      ".code-actions select"
    );
    const option = select?.options[select.selectedIndex];
    // jsdom has no innerText
    expect((option as HTMLElement).innerText).toBe(label);
    // as written in the file
    expect(ed.text().trim()).toBe(`\`\`\`${language}\nx\n\`\`\``);
  });
});

describe("a click below the text", () => {
  const setup = (value: string, readOnly = false) => {
    const { ed, view } = renderEditor({ value, readOnly });
    view.dom.getBoundingClientRect = () => ({ bottom: 100 }) as DOMRect;
    return { ed, view };
  };

  test("puts the cursor at the end", async () => {
    const { ed, view } = setup("one\n\ntwo");
    await act(async () => {
      expect(ed.focusFromBelow(150)).toBe(true);
      typeText(view, "Z");
    });
    expect(ed.text().trim()).toBe("one\n\ntwoZ");
  });

  test("not beside the text, nor in a note only read", async () => {
    expect(setup("one").ed.focusFromBelow(50)).toBe(false);
    expect(setup("one", true).ed.focusFromBelow(150)).toBe(false);
  });

  test("not at the end of a folded part", async () => {
    const { ed, view } = setup("# a\n\none");
    view.dom.lastElementChild?.classList.add("folded-content");
    expect(ed.focusFromBelow(150)).toBe(false);
  });
});
