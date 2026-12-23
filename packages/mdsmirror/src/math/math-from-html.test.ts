import { markMath, texOf } from "./math-from-html";

const marked = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  markMath(root);
  return root.innerHTML;
};

test.each([
  ["a% c1\n% c2\nb", "ab"],
  ["% c1\n% c2\nb", "b"],
  ["a &= b\\\\%\nc &= d", "a &= b\\\\c &= d"],
  ["50\\% x", "50\\% x"],
])("the comments of %j", (source, tex) => {
  const math = document.createElement("math");
  math.setAttribute("alttext", source);
  expect(texOf(math)).toBe(tex);
});

test("an image of Wikipedia alone in a `dl` is a block", () => {
  const img = '<img src="https://w.org/media/math/render/svg/1" alt="x^2">';
  expect(marked(`<dl><dd>${img}</dd></dl>`)).toBe(
    "<math-display>x^2</math-display>"
  );
  expect(marked(`<dl><dd>${img}<img src="a.png"></dd></dl>`)).toContain(
    "<math-inline>"
  );
});

test.each([
  [
    "a $$\\text{50\\% of \\$5}$$",
    "a <math-display>\\text{50\\% of \\$5}</math-display>",
  ],
  ["Price \\$5+$x$", "Price \\$5+<math-inline>x</math-inline>"],
  ["a $$ $$ b", "a $$ $$ b"],
  ["a \\( \\) b", "a \\( \\) b"],
  [
    "\\(a\\) \\[b\\] $c$ $5, $6",
    "<math-inline>a</math-inline> <math-display>b</math-display> <math-inline>c</math-inline> $5, $6",
  ],
])("%s", (text, html) => {
  expect(marked(text)).toBe(html);
});
