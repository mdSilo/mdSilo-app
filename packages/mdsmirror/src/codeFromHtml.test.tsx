import * as React from "react";
import { act, render } from "@testing-library/react";
import MsEditor from "./index";
import { domToMarkdown } from "./server";

// jsdom does not scroll
Element.prototype.scrollIntoView = vi.fn();

const setup = async (defaultValue: string) => {
  const ref = React.createRef<MsEditor>();
  render(<MsEditor ref={ref} defaultValue={defaultValue} />);
  await act(async () => undefined);
  return ref.current as MsEditor;
};

const paste = async (html: string) => {
  const ed = await setup("");
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, {
    clipboardData: {
      files: [],
      getData: (type: string) =>
        type === "text/html" ? html : type === "text/plain" ? "the text" : "",
    },
  });
  await act(async () => void ed.view.dom.dispatchEvent(event));
  return ed.text().trim();
};

const clip = async (html: string) =>
  domToMarkdown(new DOMParser().parseFromString(html, "text/html").body).trim();

describe.each([
  ["pasted", paste],
  ["converted", clip],
])("the code of a web page, %s", (_, markdownOf) => {
  test("in a line", async () => {
    expect(await markdownOf("<p>a <code>x y</code> b</p>")).toBe("a `x y` b");
    expect(
      await markdownOf(
        '<ul><li><a href="https://x.y"><code>f()</code></a></li></ul>'
      )
    ).toBe("- [`f()`](https://x.y)");
  });

  test("as a block: one, its lines and spaces kept", async () => {
    expect(
      await markdownOf(
        "<p>a</p><pre><code>if x:\n  <b>y</b>\n</code></pre><p>b</p>"
      )
    ).toBe("a\n\n```\nif x:\n  y\n```\n\nb");
    expect(await markdownOf("<p>a</p><pre>x\n  y</pre>")).toBe(
      "a\n\n```\nx\n  y\n```"
    );
  });

  test("the language of a block", async () => {
    const python = "```python\nx\n```";
    expect(
      await markdownOf('<pre><code class="hljs language-python">x</code></pre>')
    ).toBe(python);
    expect(
      await markdownOf('<pre class="lang-python"><code>x</code></pre>')
    ).toBe(python);
  });

  test.each([
    ['<pre class="brush: js notranslate"><code>x</code></pre>', "javascript"],
    [
      '<div class="highlight highlight-source-shell"><pre>x</pre></div>',
      "bash",
    ],
    ['<div class="highlight-text-html-basic"><pre>x</pre></div>', "markup"],
    [
      '<div class="language-rb highlighter-rouge"><div class="highlight"><pre class="highlight"><code>x</code></pre></div></div>',
      "ruby",
    ],
    ['<pre><code data-lang="Go">x</code></pre>', "go"],
    ['<pre><code class="language-zig">x</code></pre>', "zig"],
    // of several blocks, not of this one; not a name
    ['<div class="lang-de"><pre>x</pre><pre>y</pre></div>', ""],
    ['<pre data-lang="a `b`">x</pre>', ""],
    ['<pre><code class="language-plaintext">x</code></pre>', ""],
    ['<div class="code-block"><pre><code>x</code></pre></div>', ""],
  ])("the language as others tell it: %s", async (html, language) => {
    const markdown = await markdownOf(html);
    expect(markdown.split("\n")[0]).toBe("```" + language);
  });
});

test("the code of the editor itself is copied and pasted as it is", async () => {
  const markdown =
    "a `x` b\n\n```python\nif x:\n  y\n```\n\n```\nz\n```\n\nend";
  const { view } = await setup(markdown);
  const { dom } = view.serializeForClipboard(
    view.state.doc.slice(0, view.state.doc.content.size)
  );
  expect(await paste(dom.innerHTML)).toBe(markdown);
});
