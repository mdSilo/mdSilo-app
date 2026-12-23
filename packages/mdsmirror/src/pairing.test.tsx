import { Node, Schema } from "prosemirror-model";
import { parser, renderToHtml, schema, serializer } from "./server";
import { renderEditor } from "./testUtils";

const paragraph = (of: Schema, ...content: (string | [string, string])[]) =>
  of.nodes.doc.create(
    null,
    of.nodes.paragraph.create(
      null,
      content.map((part) =>
        typeof part === "string"
          ? of.text(part)
          : part[0] === "math"
            ? of.nodes.math_inline.create(null, of.text(part[1]))
            : of.text(part[1], [of.marks[part[0]].create()])
      )
    )
  );

/** The parts with their marks, but the escapes */
const partsOf = (doc: Node) => {
  const parts: string[] = [];
  let last = "";
  doc.descendants((node) => {
    if (!node.isInline) return true;
    const names = node.marks
      .map((mark) => mark.type.name)
      .filter((name) => name !== "escape");
    const key = node.isText ? names.join() : node.type.name;
    if (parts.length && key === last) parts[parts.length - 1] += node.text;
    else parts.push(`${key}:${node.textContent}`);
    last = key;
    return false;
  });
  return parts;
};

const written = (...content: (string | [string, string])[]) =>
  serializer.serialize(paragraph(schema, ...content));

describe("text that looks like a mark", () => {
  test.each([
    ["==a==", "\\==a\\=="],
    ["a==b==c", "a\\==b\\==c"],
    ["^b^", "\\^b\\^"],
    ["2^3^4", "2\\^3\\^4"],
    ["!!a!!", "\\!!a\\!!"],
    ["see #a# b", "see \\#a\\# b"],
    ["{{a}}", "\\{{a}}"],
    ["{{a|b}}", "\\{{a|b}}"],
  ])("%s is still a text", (text, md) => {
    expect(written(text)).toBe(md);
    expect(partsOf(parser.parse(md))).toEqual([`:${text}`]);
    expect(serializer.serialize(parser.parse(md))).toBe(md);
  });

  test.each([
    "a == b, c == d",
    'if (x=="a" && y=="b")',
    "a==b",
    "wow!! ok!!",
    "x^2 + y^2",
    "C# and F#, #1 #2",
    "[^1] and [^2]",
    "{{ }} and {{a}",
    "$5 and $6",
    "$HOME",
  ])("%s has no escape", (text) => {
    expect(written(text)).toBe(text);
    expect(partsOf(parser.parse(text))).toEqual([`:${text}`]);
  });

  test("next to a real one", () => {
    // it needs none here, and would break the highlight there
    expect(written("a==b ", ["highlight", "c"])).toBe("a==b ==c==");
    const beside = written("a==b", ["highlight", "c"]);
    expect(partsOf(parser.parse(beside))).toEqual([":a==b", "highlight:c"]);
    expect(
      partsOf(parser.parse(written("a=", ["highlight", "c"], "=")))
    ).toEqual([":a=", "highlight:c", ":="]);
  });
});

describe("superscript", () => {
  test("no space in it, as in Pandoc", () => {
    expect(partsOf(parser.parse("x^2 + y^2"))).toEqual([":x^2 + y^2"]);
    expect(partsOf(parser.parse("x^2^ + y^2^"))).toEqual([
      ":x",
      "sup:2",
      ":" + " + y",
      "sup:2",
    ]);
    expect(partsOf(parser.parse("a[^1] b[^2] c[^1][^2]"))).toEqual([
      ":a[^1] b[^2] c[^1][^2]",
    ]);
    expect(renderToHtml("x^2 + y^2")).toBe("<p>x^2 + y^2</p>");
  });

  test.each([
    ["sup", "x^a\\ b^"],
    ["sub", "x~a\\ b~"],
  ])("a space in %s is escaped", (mark, md) => {
    expect(written("x", [mark, "a b"])).toBe(md);
    expect(partsOf(parser.parse(md))).toEqual([":x", `${mark}:a b`]);
    expect(serializer.serialize(parser.parse(md))).toBe(md);
  });

  test("a delimiter in it", () => {
    for (const [mark, text] of [
      ["sup", "a^b"],
      ["sub", "a~b"],
    ]) {
      const md = written([mark, text]);
      expect(partsOf(parser.parse(md))).toEqual([`${mark}:${text}`]);
    }
  });
});

// what is after the first line used to be lost
test("the lines of a bold text are all written", () => {
  expect(written(["strong", "a \nb"], " c")).toBe("**a \nb** c");
  expect(serializer.serialize(parser.parse("*a* \n**b\nc** d"))).toContain("c");
});

test("what is in a link pairs only in it", () => {
  const md = "[#1](https://a.b/1) and [#2](https://a.b/2), x#y";
  expect(serializer.serialize(parser.parse(md))).toBe(md);
});

test("a `!` before a link does not make an image of it", () => {
  const link = schema.marks.link.create({ href: "https://a.b" });
  const { doc, paragraph: p } = schema.nodes;
  const from = doc.create(
    null,
    p.create(null, [schema.text("see!"), schema.text("c", [link])])
  );
  const md = serializer.serialize(from);
  expect(md).toBe("see\\![c](https://a.b)");
  expect(partsOf(parser.parse(md))).toEqual([":see!", "link:c"]);
});

describe("math", () => {
  const editor = () => {
    const { ed } = renderEditor({ value: "" });
    return {
      schema: ed.schema as Schema,
      read: (md: string) => ed.parser.parse(md) as Node,
      write: (doc: Node) => ed.serializer.serialize(doc),
    };
  };

  test("`$$` not closed does not take what follows", () => {
    const { read, write } = editor();
    const types = (md: string) => {
      const names: string[] = [];
      read(md).forEach((node) => void names.push(node.type.name));
      return names;
    };
    for (const md of ["$$\nx\n\n# h\n\nend", "$$ x\n\n# h\n\nend"]) {
      expect(types(md)).toEqual(["paragraph", "heading", "paragraph"]);
      expect(write(read(md))).toBe(md);
    }
    expect(types("a\n$$\nb")).toEqual(["paragraph"]);
    expect(types("a\n$$\nx\n$$\n# h")).toEqual([
      "paragraph",
      "math_display",
      "heading",
    ]);
    expect(types("$$ x $$\n\n$$\ny\n\nz\n$$\n\n$$\n\nend")).toEqual([
      "math_display",
      "math_display",
      "paragraph",
      "paragraph",
    ]);
    // the one in a list ends with it
    expect(types("- $$\n  x\n\nb\n\n$$\ny\n$$")).toEqual([
      "bullet_list",
      "paragraph",
      "math_display",
    ]);
  });

  test("many of them do not take long", () => {
    const { read } = editor();
    const start = performance.now();
    expect(read("$$ x\n\n".repeat(5000)).childCount).toBe(5000);
    expect(performance.now() - start).toBeLessThan(4000);
  });

  test("a text that looks like a formula", () => {
    const { schema: of, read, write } = editor();
    for (const [text, md] of [
      ["$a$", "\\$a\\$"],
      ["$5 and $6", "$5 and $6"],
      ["$HOME", "$HOME"],
    ]) {
      expect(write(paragraph(of, text))).toBe(md);
      expect(partsOf(read(md))).toEqual([`:${text}`]);
    }
    const mixed = paragraph(of, "a$", ["math", "x"], " $5 b$");
    expect(partsOf(read(write(mixed)))).toEqual(partsOf(mixed));
    expect(write(paragraph(of, "$5 ", ["math", "x"]))).toBe("$5 $x$");
  });

  test("a formula read as a text, without math, is kept", () => {
    const md = "a $x$ b";
    expect(serializer.serialize(parser.parse(md))).toBe(md);
  });
});
