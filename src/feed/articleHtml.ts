import katex from "katex";
import { markCode, markMath } from "mdsmirror";
import { sanitizeHtml } from "@/lib/sanitize";

// an inert document: nothing loads or runs while parsing
const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html").body;

/**
 * The HTML of an article, sanitized. Its math is kept as `math-inline` and
 * `math-display` with the TeX: found before, as its MathML and classes are not
 * kept; nor are those of code, whose language is kept as `data-language`.
 */
export function cleanArticle(html: string): HTMLElement {
  const body = parse(html);
  markMath(body);
  markCode(body);
  return parse(sanitizeHtml(body.innerHTML));
}

/** The HTML of an article to show, its math as MathML. */
export function articleHtml(html: string): string {
  const body = cleanArticle(html);
  for (const el of body.querySelectorAll("math-inline, math-display")) {
    // made by KaTeX of text, so safe after sanitizing
    el.outerHTML = katex.renderToString(el.textContent ?? "", {
      displayMode: el.localName === "math-display",
      output: "mathml",
      throwOnError: false,
    });
  }
  return body.innerHTML;
}
