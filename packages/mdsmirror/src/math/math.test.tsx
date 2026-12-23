import * as React from "react";
import { act, render } from "@testing-library/react";
import { AllSelection, NodeSelection, TextSelection } from "prosemirror-state";
import { CellSelection } from "prosemirror-tables";
import katex from "katex";
import MsEditor from "../index";
import { renderEditor } from "../testUtils";

const setup = async (defaultValue: string) => {
  const ref = React.createRef<MsEditor>();
  render(<MsEditor ref={ref} defaultValue={defaultValue} />);
  await act(async () => undefined);
  return ref.current as MsEditor;
};

const markdownOf = async (html: string, text = "the text") => {
  const ed = await setup("");
  const event = new Event("paste", { bubbles: true, cancelable: true });
  const data: Record<string, string> = {
    "text/html": html,
    "text/plain": text,
  };
  Object.assign(event, {
    clipboardData: { files: [], getData: (type: string) => data[type] ?? "" },
  });
  await act(async () => {
    ed.view.dom.dispatchEvent(event);
  });
  return ed.text().trim();
};

// jsdom does not scroll
Element.prototype.scrollIntoView = vi.fn();

// as Wikipedia writes it: the MathML hidden, the image shown
const wiki = (tex: string, kind = "inline") =>
  `<span class="mwe-math-element mwe-math-element-${kind}">` +
  `<span class="mwe-math-mathml-${kind} mwe-math-mathml-a11y" style="display: none;">` +
  `<math alttext="{\\displaystyle ${tex}}"><semantics><mrow><mi>x</mi></mrow>` +
  `<annotation encoding="application/x-tex">{\\displaystyle ${tex}}</annotation></semantics></math></span>` +
  `<img src="https://wikimedia.org/api/rest_v1/media/math/render/svg/1" class="mwe-math-fallback-image-${kind}" alt="{\\displaystyle ${tex}}"></span>`;

describe("math copied as text", () => {
  const textOf = (ed: MsEditor, from: number, to: number) => {
    const { doc } = ed.view.state;
    return ed.view.serializeForClipboard(doc.slice(from, to)).text;
  };

  test("keeps its delimiters, the rest is as before", async () => {
    const ed = await setup(
      "a $x^2$ **b**\n\n$$\n\\frac{a}{b}\n$$\n\n> $y$\n\n- one\n- $z$"
    );
    const text = textOf(ed, 0, ed.view.state.doc.content.size);
    expect(text).toBe("a $x^2$ b\n\n$$\n\\frac{a}{b}\n$$\n\n$y$\n\none\n\n$z$");
  });

  test("text without math is not changed", async () => {
    const ed = await setup("costs $5\n\n```\ncode\n```\n\nlast");
    const { doc } = ed.view.state;
    expect(textOf(ed, 0, doc.content.size)).toBe(
      doc.textBetween(0, doc.content.size, "\n\n")
    );
    expect(textOf(ed, 2, 5)).toBe("ost");
  });
});

describe("math in the selection", () => {
  const selected = (ed: MsEditor) =>
    [...ed.view.dom.querySelectorAll(".math-select")].map(
      (el) => el.querySelector("annotation")?.textContent
    );

  test("is shown as such, wherever it is", async () => {
    const ed = await setup("a $x$ b $y$\n\n> - $z$\n\n$$\nw\n$$\n\nend");
    const select = (f: (tr: typeof ed.view.state.tr) => void) =>
      act(async () => {
        const { tr } = ed.view.state;
        f(tr);
        ed.view.dispatch(tr);
      });
    expect(selected(ed)).toEqual([]);

    await select((tr) => tr.setSelection(new AllSelection(tr.doc)));
    expect(selected(ed)).toEqual(["x", "y", "z", "w"]);

    // `a $x$ b`
    await select((tr) => tr.setSelection(TextSelection.create(tr.doc, 1, 7)));
    expect(selected(ed)).toEqual(["x"]);

    await select((tr) => tr.setSelection(TextSelection.create(tr.doc, 1)));
    expect(selected(ed)).toEqual([]);
  });

  test("in the cells selected only", async () => {
    const ed = await setup(
      "| a | b |\n|---|---|\n| $x$ | $y$ |\n| $z$ | $w$ |"
    );
    const cells: number[] = [];
    ed.view.state.doc.descendants((node, pos) => {
      if (node.type.name === "td") cells.push(pos);
    });
    // the first column
    await act(async () => {
      const { tr } = ed.view.state;
      ed.view.dispatch(
        tr.setSelection(CellSelection.create(tr.doc, cells[0], cells[2]))
      );
    });
    expect(selected(ed)).toEqual(["x", "z"]);
  });
});

describe("math of web pages", () => {
  test("of KaTeX, in a line and as a block", async () => {
    const inline = katex.renderToString("a^2 + \\frac{b}{c}");
    const block = katex.renderToString("\\sum_i x_i", { displayMode: true });
    expect(await markdownOf(`<p>so ${inline} is</p>`)).toBe(
      "so $a^2 + \\frac{b}{c}$ is"
    );
    expect(await markdownOf(`<p>so</p><p>${block}</p><p>end</p>`)).toMatch(
      /^so\n\n\$\$\n\\sum_i x_i\n\$\$\n\nend$/
    );
  });

  test("whose text looks like Markdown", async () => {
    // as copied: a symbol a line, those with a digit as items of a list
    const text = "so\n\n1 a\n2 b\n\nx\n=\n2\n";
    const html = `<p>so ${katex.renderToString("x=\\frac{1}{2}")}</p>`;
    expect(await markdownOf(html, text)).toBe("so $x=\\frac{1}{2}$");
  });

  test("of Wikipedia", async () => {
    expect(await markdownOf(`<p>If ${wiki("x_{1}")}, then</p>`)).toBe(
      "If $x_{1}$, then"
    );
    const block = "$$\nE=mc^{2}\n$$";
    expect(await markdownOf(wiki("E=mc^{2}", "block"))).toBe(block);
    expect(await markdownOf(`<dl><dd>${wiki("E=mc^{2}")}</dd></dl>`)).toBe(
      block
    );
    // what is hidden may not be copied, only the image
    expect(
      await markdownOf(
        `<p>a <img class="mwe-math-fallback-image-inline" alt="{\\displaystyle b}" src="x.svg"></p>`
      )
    ).toBe("a $b$");
  });

  test("a list of definitions with math in it is not a formula", async () => {
    const md = await markdownOf(
      `<dl><dd>where ${wiki("m")} is the mass</dd></dl>`
    );
    expect(md).toBe("where $m$ is the mass");
  });

  test("of arXiv, over several lines with comments", async () => {
    const math = (display: string) =>
      `<math class="ltx_Math" alttext="a%\n+50\\%\n b" display="${display}"><mi>a</mi></math>`;
    expect(await markdownOf(`<p>x ${math("inline")} y</p>`)).toBe(
      "x $a+50\\% b$ y"
    );
    expect(await markdownOf(math("block"))).toBe("$$\na+50\\% b\n$$");
  });

  test("a style of a part of it is kept", async () => {
    const md = await markdownOf(
      `<p><math alttext="{\\displaystyle a}+{b}"><mi>a</mi></math></p>`
    );
    expect(md).toBe("${\\displaystyle a}+{b}$");
  });

  test("without its source, which browsers do not copy when hidden", async () => {
    const copied = (tex: string, displayMode = false) =>
      katex
        .renderToString(tex, { displayMode })
        .replace(/<annotation.*?<\/annotation>/s, "");
    expect(await markdownOf(`<p>so ${copied("\\sqrt{2}+x_1")} is</p>`)).toBe(
      "so $\\sqrt{2}+x_1$ is"
    );
    expect(await markdownOf(`<p>${copied("\\frac{a}{b}", true)}</p>`)).toBe(
      "$$\n\\frac{a}{b}\n$$"
    );
  });

  test("of Wikipedia, as its pages are now", async () => {
    const joiner = '<span typeof="mw:Entity">\u2060</span>';
    const data = JSON.stringify({ body: { extsrc: "\\textstyle ax^2 = 0" } });
    const math = `<math class="mwe-math-element mwe-math-element-inline" data-mw="${data.replace(/"/g, "&quot;")}"><mi>a</mi></math>`;
    expect(
      await markdownOf(`<p>form <span>${joiner}${math}${joiner}</span>, so</p>`)
    ).toBe("form $ax^2 = 0$, so");
  });

  test("empty: nothing; and images are images", async () => {
    expect(await markdownOf("<p>a <math></math>b</p>")).toBe("a b");
    expect(await markdownOf('<p><img src="a.png" alt="cat"></p>')).toContain(
      "![cat](a.png)"
    );
  });
});

// `$$` would start a block, and take what follows
test("an empty formula writes nothing", async () => {
  const { ed, view } = renderEditor({ value: "a $x$\n\nafter" });
  const formula = view.state.doc.child(0).child(1);
  expect(formula.type.name).toBe("math_inline");
  await act(async () => {
    view.dispatch(view.state.tr.delete(4, 5));
  });
  expect(ed.text()).not.toContain("$");
  await act(async () => {
    view.dispatch(view.state.tr.insertText(" x\n+1 ", 4));
  });
  expect(ed.text()).toBe("a $x +1$\n\nafter");
});

describe("editing a formula", () => {
  test("the one a note starts with opens on the first click", async () => {
    const ed = await setup("$$\na+b\n$$\n\nend");
    const node = ed.view.dom.querySelector(".math-node") as HTMLElement;
    await act(async () => {
      ed.view.dom.focus();
      node.click();
    });
    expect(node.querySelector(".ProseMirror")).not.toBeNull();
    // and closes once the cursor is elsewhere
    await act(async () => {
      const { state, dispatch } = ed.view;
      dispatch(state.tr.setSelection(TextSelection.atEnd(state.doc)));
    });
    expect(node.querySelector(".ProseMirror")).toBeNull();
  });

  test("not when it is read only", async () => {
    const { ed } = renderEditor({ value: "$$\na\n$$", readOnly: true });
    const node = ed.view.dom.querySelector(".math-node") as HTMLElement;
    await act(async () => node.click());
    expect(node.querySelector(".ProseMirror")).toBeNull();
  });

  test("Home and End stay in a formula of a line", async () => {
    const ed = await setup("a $xyz$ b");
    await act(async () => {
      const { state, dispatch } = ed.view;
      dispatch(state.tr.setSelection(NodeSelection.create(state.doc, 3)));
      ed.view.focus();
    });
    const inner = ed.view.dom.querySelector(".math-node .ProseMirror")!;
    const press = (key: string, shiftKey = false) => {
      const event = new KeyboardEvent("keydown", {
        key,
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      inner.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect([press("End"), press("Home"), press("End", true)]).toEqual([
      true,
      true,
      true,
    ]);
  });
});
