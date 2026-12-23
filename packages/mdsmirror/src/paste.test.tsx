import { act } from "@testing-library/react";
import { normalizePastedMarkdown } from "./plugins/PasteHandler";
import { paste, renderEditor, select } from "./testUtils";

describe("paste", () => {
  test("an address over a selection in a code block replaces it", async () => {
    const { ed, view } = renderEditor({ value: "```js\nabc\n```" });
    await act(async () => {
      select(view, 1, 4);
      paste(view, { "text/plain": "https://a.b" });
    });
    expect(view.state.doc.child(0).textContent).toBe("https://a.b");
    expect(ed.text()).toContain("```js\nhttps://a.b\n```");
  });

  test("an address over a selection in a text links it", async () => {
    const { ed, view } = renderEditor({ value: "abc" });
    await act(async () => {
      select(view, 1, 4);
      paste(view, { "text/plain": "https://a.b" });
    });
    expect(ed.text().trim()).toBe("[abc](https://a.b)");
  });

  test("code in pasted markdown is as it was", async () => {
    const code = "a\n\n\nb\n[x] c";
    const { view } = renderEditor({ value: "" });
    await act(async () => {
      select(view, 1);
      paste(view, { "text/plain": `# t\n\n\`\`\`js\n${code}\n\`\`\`` });
    });
    let found = "";
    view.state.doc.descendants((node) => {
      if (node.type.name === "code_block") found = node.textContent;
    });
    expect(found).toBe(code);
  });
});

describe("normalizePastedMarkdown", () => {
  test("math that is not closed is a text", () => {
    expect(normalizePastedMarkdown("$$\na\n\nb")).toBe("$$\na\n\nb");
  });

  test("empty lines and checkboxes of the text", () => {
    expect(normalizePastedMarkdown("a\n\n\nb")).toBe("a\n\n\\\nb");
    // one only separates the blocks
    expect(normalizePastedMarkdown("# a\n\n- b\n\nc")).toBe("# a\n\n- b\n\nc");
    expect(normalizePastedMarkdown("[x] a")).toBe("- [x] a");
  });

  test.each([
    "```\na\n\n[x] b\n```",
    "~~~~js\na\n\n~~~\n\nb\n~~~~",
    "- ```\n  a\n\n  b\n  ```",
    "$$\na\n\nb\n$$",
    // not closed: to the end
    "```\na\n\nb",
  ])("%j is kept", (text) => {
    expect(normalizePastedMarkdown(text)).toBe(text);
    // what is around it is not
    expect(normalizePastedMarkdown(`[ ] c\n${text}`)).toBe(`- [ ] c\n${text}`);
  });
});

test("a paste without text keeps the code selected", () => {
  const { ed, view } = renderEditor({ value: "```js\nabc\n```" });
  select(view, 1, 4);
  paste(view, {});
  expect(ed.text()).toContain("abc");
});

test.each([
  [
    "closed by a longer fence",
    "```\n[ ] a\n````\n[ ] b",
    "```\n[ ] a\n````\n- [ ] b",
  ],
  ["with backticks after `~~~`", "~~~a`b\n[ ] a\n~~~", "~~~a`b\n[ ] a\n~~~"],
  ["of Windows", "a\r\n\r\n\r\nb\r\n[ ] c", "a\n\n\\\nb\n- [ ] c"],
])("pasted text %s", (_, text, expected) => {
  expect(normalizePastedMarkdown(text)).toBe(expected);
});
