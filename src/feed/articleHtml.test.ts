import { describe, expect, test } from "vitest";
import katex from "katex";
import { articleHtml } from "./articleHtml";
import { htmlToMarkdown } from "./clip";
import { articleOfPage } from "./fullText";

const block = "$$\n\\frac{a}{b}\n$$";

describe("the language of code, clipped", () => {
  const code = '<div class="highlight-source-python"><pre>x</pre></div>';
  const python = "```python\nx\n```";

  test("of the feed, and of what is shown", () => {
    expect(htmlToMarkdown(code)).toBe(python);
    expect(htmlToMarkdown(articleHtml(code))).toBe(python);
  });

  test("of a page, by Readability", async () => {
    const text = `<p>${"Some words of the article, to be long. ".repeat(20)}</p>`;
    const page = await articleOfPage(
      `<html><head><title>T</title></head><body><article>${text}${code}${text}</article></body></html>`,
      "https://x.y/a",
    );
    expect(htmlToMarkdown(page?.html ?? "")).toContain(python);
  });
});

describe("the math of an article, clipped", () => {
  test("of KaTeX", () => {
    const inline = katex.renderToString("x_1^2");
    const display = katex.renderToString("\\frac{a}{b}", { displayMode: true });
    expect(
      htmlToMarkdown(`<p>so ${inline} is</p><p>${display}</p><p>end</p>`),
    ).toBe(`so $x_1^2$ is\n\n${block}\n\nend`);
  });

  test("not rendered yet, but not in code", () => {
    const md = htmlToMarkdown(
      "<p>if \\(x_1\\) and \\(y\\), costs $5</p><p>\\[\\frac{a}{b}\\]</p>" +
        "<p>$$\\frac{a}{b}$$</p><p><code>\\(z\\)</code></p>",
    );
    expect(md).toContain(
      `if $x_1$ and $y$, costs $5\n\n${block}\n\n${block}\n\n`,
    );
    expect(md).toContain("`\\(z\\)`");
  });

  test("of `$`, not escaped as text is; prices are not math", () => {
    expect(
      htmlToMarkdown("<p>so $x_{1}^{*}$, $y_{2}^{*}$, $5 and $6, US$ 7</p>"),
    ).toBe("so $x_{1}^{*}$, $y_{2}^{*}$, $5 and $6, US$ 7");
  });

  test.each([
    "https://wikimedia.org/api/rest_v1/media/math/render/svg/1",
    "https://s0.wp.com/latex.php?latex=b&bg=ffffff",
  ])("of an image: %s", (src) => {
    expect(
      htmlToMarkdown(`<p>a <img src="${src}" alt="{\\displaystyle b}"></p>`),
    ).toBe("a $b$");
  });

  test("of a page, by Readability", async () => {
    const text = "<p>" + "Some words of the article, to be long. ".repeat(20);
    const page = await articleOfPage(
      `<html><head><title>T</title></head><body><article>${text}</p><p>so ${katex.renderToString("x_1^2")} is</p>` +
        `<p>${katex.renderToString("\\frac{a}{b}", { displayMode: true })}</p>${text}</p></article></body></html>`,
      "https://x.y/a",
    );
    const md = htmlToMarkdown(page?.html ?? "");
    expect(md).toContain("so $x_1^2$ is");
    expect(md).toContain(`\n\n${block}\n\n`);
  });

  test("of what is shown: as from the source", () => {
    const html = "<p>so \\(x_1\\) is</p><p>\\[\\frac{a}{b}\\]</p>";
    const shown = articleHtml(html);
    expect(shown).toContain("<math");
    expect(htmlToMarkdown(shown)).toBe(htmlToMarkdown(html));
  });

  test("is safe: no markup from the TeX, nor in it", () => {
    const evil =
      "<p>\\(&lt;img src=x onerror=alert(1)&gt;\\)</p>" +
      "<math-inline><img src=x onerror=alert(1)></math-inline>" +
      '<p>\\(\\href{javascript:alert(1)}{a}\\)</p><math alttext="&lt;script&gt;alert(1)&lt;/script&gt;"></math>';
    const div = document.createElement("div");
    div.innerHTML = articleHtml(evil);
    expect(div.querySelector("[onerror], script, a[href], [href]")).toBeNull();
  });
});
