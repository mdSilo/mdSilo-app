import { Mark, Node, Schema } from "prosemirror-model";
import { domToMarkdown } from "./server";
import { renderEditor } from "./testUtils";

// with math, unlike the parser of the server
const { ed } = renderEditor({ value: "" });
const schema = ed.schema as Schema;
const write = (doc: Node): string => ed.serializer.serialize(doc);
const read = (md: string) => ed.parser.parse(md) as Node;

const m = (name: string, attrs?: object) => schema.marks[name].create(attrs);
const link = (href = "https://a.b") => m("link", { href });
const t = (text: string, ...marks: Mark[]) => schema.text(text, marks);
const node = (type: string, ...content: Node[]) =>
  schema.nodes[type].create(null, content);
const p = (...content: Node[]) => node("paragraph", ...content);
const img = () => schema.nodes.image.create({ src: "a.png" });
const br = () => schema.nodes.br.create();
const math = (tex: string) => node("math_inline", t(tex));
const doc = (...content: Node[]) => node("doc", ...content);

/** The blocks, and each char but the spaces with its marks but the escapes */
const contentOf = (of: Node) => {
  const out: string[] = [];
  of.descendants((child) => {
    if (!child.isInline || child.type.name === "math_inline") {
      out.push(`<${child.type.name}>`);
      return !child.type.name.startsWith("math");
    }
    const marks = child.marks
      .map(({ type, attrs }) => type.name + decodeURI(attrs.href ?? ""))
      .filter((name) => name !== "escape")
      .sort();
    for (const char of (child.text ?? child.type.name).replace(/\s/g, "")) {
      out.push(`${marks.join()}:${char}`);
    }
    return false;
  });
  return out;
};

describe("text is still a text when read again", () => {
  const url = "https://e.com/a[b]*c*";
  test.each<[string, Node]>([
    ["`$` before a mark", doc(p(t("$a$"), t("1", m("strong"))))],
    ["`$` in code", doc(p(t("$"), t("$", m("code_inline"))))],
    ["`$` around a link", doc(p(t("$"), t(" x", link()), t("$")))],
    [
      "`$` in a link and its address",
      doc(p(t("price $5", link("https://e.com/a$b")))),
    ],
    ["`$` in a link and after it", doc(p(t("$5", link()), t(" a$b")))],
    ["`!` before a link with a space", doc(p(t("see!"), t(" a", link())))],
    ["`~` in a subscript", doc(p(t("a ~ b", m("sub"))))],
    [
      "`#` on a line in a quote",
      doc(node("blockquote", p(t("a\n", m("strong")), t("# b")))),
    ],
    [
      "`-` on a line in an item",
      doc(
        node(
          "bullet_list",
          node("list_item", p(t("a\n", m("strong")), t("- b")))
        )
      ),
    ],
    ["`===` under a marked text", doc(p(t("a\n", m("strong")), t("===")))],
    ["`===` under an image", doc(p(img(), t("\n===")))],
    ["`===` after an image and a break", doc(p(img(), br(), t("===")))],
    ["`===` under a break", doc(p(img(), br(), t("\n===")))],
    ["`===` under a formula", doc(p(math("x"), t("\n===")))],
    ["`#` indented", doc(p(t("a\n  # b")))],
    ["`-` indented", doc(p(t("a\n  - b")))],
    ["`1.` indented", doc(p(t("a\n   1. b")))],
    ["`===` indented", doc(p(t("a\n  ===")))],
    [
      "`<!--` over marks",
      doc(p(t("a <!-- "), t("b", m("strong")), t(" --> c"))),
    ],
    [
      "`<!--` over blocks",
      doc(p(t("<!-- a")), p(t("b", m("em"))), p(t("c -->"))),
    ],
    ["`$$` over blocks", doc(p(t("$$")), p(t("b")), p(t("$$")))],
    [
      "`$$` before a formula",
      doc(p(t("$$")), p(t("b")), node("math_display", t("x"))),
    ],
    [
      "an address in a link with more",
      doc(p(t("bold ", m("strong"), link(url)), t(url, link(url)))),
    ],
  ])("%s", (_, from) => {
    const md = write(from);
    const back = read(md);
    expect(contentOf(back), md).toEqual(contentOf(from));
    // and saving it again changes nothing more
    const again = write(back);
    expect(write(read(again)).trim()).toBe(again.trim());
  });

  test.each([
    ["==foo `==`"],
    ["<!-- open"],
    ["$$ open"],
    ["===\n\ntext"],
    ["![](a.png)\n\n==="],
    ["[for $5](https://a.b/$c)"],
  ])("%s has no escape", (md) => {
    expect(write(read(md)).trim()).toBe(md);
  });

  test("`$$` is escaped once something after closes it", () => {
    const open = p(t("$$"));
    expect(write(doc(open, p(t("a"))))).toBe("$$\n\na");
    // the same block: what it was written as is not kept
    expect(write(doc(open, p(t("$$"))))).toBe("\\$\\$\n\n$$");
    expect(write(doc(open, p(t("a"))))).toBe("$$\n\na");
  });
});

test("a formula is not closed after the text of a link", () => {
  const types = (md: string) => {
    const found: string[] = [];
    read(md).descendants((child) => {
      if (child.isInline) found.push(child.type.name);
      return !child.isInline;
    });
    return found;
  };
  expect(types("[$x$](https://a.b)")).toEqual(["math_inline"]);
  expect(types("$[0,1](x)$")).toEqual(["math_inline"]);
  expect(types("[$5](https://a.b/$c) d")).toEqual(["text", "text"]);
});

test("a superscript has no space, with code between", () => {
  const md = "x^2`^` + y`^`2^";
  expect(contentOf(read(md)).some((char) => char.startsWith("sup"))).toBe(
    false
  );
  expect(contentOf(read("x^a\\ b^")).join()).toContain("sup:b");
});

describe("tables", () => {
  const cells = (row: string) => {
    const found: string[] = [];
    read(`| x | y |\n|---|---|\n${row}`).descendants((child) => {
      if (child.type.name === "td") found.push(child.textContent);
      return true;
    });
    return found;
  };

  test("only the pipe of an alias is of its cell", () => {
    expect(cells("| [[a | b}} |")).toEqual(["[[a", "b}}"]);
    expect(cells("| `[[a` | `b]]` |")).toEqual(["[[a", "b]]"]);
    expect(cells("| [[a|b]] | {{c|d}} |")).toHaveLength(2);
    expect(cells("| [[a|b]] | {{c|d}} |")[1]).toContain("d");
  });

  test("a link by title at the end of a long text is no slower", () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `line ${i}`);
    // the text of all the lines after was copied at each line
    const slice = vi.spyOn(String.prototype, "replace");
    read([...lines, "[[x]]"].join("\n\n"));
    const long = slice.mock.contexts.filter((s) => String(s).length > 20000);
    slice.mockRestore();
    expect(long.length).toBeLessThan(10);
  });
});

test("a `.code-block` of a page without a `code`", () => {
  const read = (html: string) =>
    domToMarkdown(new DOMParser().parseFromString(html, "text/html").body);
  expect(
    read('<div class="code-block"><pre>const x = 1;</pre></div>')
  ).toContain("const x = 1;");
  expect(read('<div class="code-block"><p>hello</p></div>')).toContain("hello");
});

test("only a link of a text is a file", () => {
  const first = (md: string) => read(md).firstChild?.type.name;
  expect(first("[a 12](./a.pdf)")).toBe("attachment");
  expect(first("[![r.pdf](i.png)](./r.pdf)")).toBe("paragraph");
});
