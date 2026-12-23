import katex from "katex";
import { texFromMathML } from "./tex-from-mathml";

/** As copied from a page: without the annotation, which is not shown */
const mathOf = (tex: string) => {
  const div = document.createElement("div");
  div.innerHTML = katex.renderToString(tex, {
    output: "mathml",
    displayMode: true,
  });
  div.querySelector("annotation")?.remove();
  return div.querySelector("math") as Element;
};

test.each([
  ["E=mc^2", "E=mc^2"],
  ["a_{ij}^{10}", "a_{ij}^{10}"],
  ["\\alpha x+\\beta", "\\alpha x+\\beta"],
  ["\\sum_{i=1}^n x_i", "\\sum_{i=1}^n x_i"],
  ["f'(x)", "f'(x)"],
  ["\\sin x", "\\sin x"],
  ["\\mathrm{abc}", "\\mathrm{abc}"],
])("%s is written as one would", (tex, expected) => {
  expect(texFromMathML(mathOf(tex))).toBe(expected);
});

// what is made of the TeX got is the same math
test.each([
  "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}",
  "\\sqrt[3]{x+1}",
  "\\int_0^\\infty e^{-x^2}\\,dx=\\frac{\\sqrt\\pi}{2}",
  "\\oint_C \\vec{F}\\cdot d\\vec{r}",
  "\\lim_{x\\to 0}\\frac{\\sin x}{x}=1",
  "\\max_{i} a_i",
  "\\log_2 n",
  "f''(x)+g'^2",
  "{(a+b)}^2",
  "{x^2}^3",
  "\\left(\\frac{a}{b}\\right)^2",
  "\\left\\{x\\mid x>0\\right\\}",
  "\\left.\\frac{a}{b}\\right|_0",
  "\\{1,2\\}",
  "\\binom{n}{k}",
  "\\hat{x}+\\bar{y}+\\tilde{z}+\\dot{a}+\\ddot{b}",
  "\\overline{AB}+\\underline{CD}+\\widehat{xyz}",
  "\\overrightarrow{AB}",
  "\\underbrace{a+b}_{n}",
  "\\overbrace{a+b}^{n}",
  "\\overset{!}{=}",
  "\\mathbb{R}^n\\to\\mathcal{L}\\mathfrak{g}\\mathbf{v}\\mathsf{s}\\mathtt{t}",
  "\\boldsymbol{x}\\boldsymbol{\\alpha}",
  "\\mathrm{d}x",
  "\\operatorname{rank}A",
  "x\\quad\\text{if } y\\;z\\:w\\,v\\!u\\ x~y",
  "\\text{50\\% of \\$5}",
  "100\\%",
  "3.14",
  "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}",
  "\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}",
  "|x|=\\begin{cases}x&x\\ge0\\\\-x&x<0\\end{cases}",
  "\\begin{aligned}a&=b\\\\&=c\\end{aligned}",
  "\\forall\\varepsilon>0\\,\\exists\\delta",
  "\\nabla\\times\\mathbf{E}=-\\frac{\\partial\\mathbf{B}}{\\partial t}",
  "P(A\\mid B)\\ne\\emptyset",
  "\\langle\\psi|\\phi\\rangle",
  "a\\le b\\Rightarrow c\\notin\\Omega",
])("%s is the same math", (tex) => {
  const math = mathOf(tex);
  expect(mathOf(texFromMathML(math)).outerHTML).toBe(math.outerHTML);
});

test.each([
  [
    "<mi mathvariant='bold'>α</mi><mi mathvariant='bold'>x</mi>",
    "\\mathbf{\\alpha x}",
  ],
  ["<mi><munder><mo>=</mo><mi>a</mi></munder></mi>", "\\underset{a}{=}"],
  ["<mtext>a\\</mtext>", "\\text{a\\textbackslash{}}"],
  [
    "<mtable columnalign=' left decimalpoint '><mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr></mtable>",
    "\\begin{array}{lc}a & b\\end{array}",
  ],
])("%s is read by KaTeX", (mathml, tex) => {
  const box = document.createElement("div");
  box.innerHTML = `<math>${mathml}</math>`;
  const made = texFromMathML(box.firstElementChild as Element);
  expect(made).toBe(tex);
  expect(() => mathOf(made)).not.toThrow();
});
