import { parser } from "../../server";

const parse = (markdown: string) => parser.parse(markdown)?.toString();

test("a hard break in a paragraph starts another one", () => {
  expect(parse("one\\\ntwo")).toBe('doc(paragraph("one"), paragraph("two"))');
});

test("a hard break in a heading over several lines is kept", () => {
  expect(parse("one\\\ntwo\n===")).toBe('doc(heading("one", br, "two"))');
});
