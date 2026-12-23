import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { parser } from "../server";
import Diagram, { DIAGRAM_DARK } from "./Diagram";

const render = vi.fn(async (id: string) => ({ svg: `<svg id="${id}"></svg>` }));
vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: (id: string) => render(id) },
}));

const md = [
  "```mermaid\ngraph TD; A-->B;\n```",
  "```javascript\nconst a = 1;\n```",
  "```mermaid\ngraph TD; C-->D;\n```",
].join("\n\n");

/** Put the cursor at the end of the code of the nth code block */
const inCode = (view: EditorView, nth: number) => {
  const ends: number[] = [];
  view.state.doc.forEach((node, offset) => {
    if (node.type.name === "code_block") ends.push(offset + node.nodeSize - 1);
  });
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, ends[nth]))
  );
};

// longer than the deferred first drawing, and the import of mermaid
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("Diagram", () => {
  let view: EditorView;

  beforeEach(async () => {
    render.mockClear();
    const plugin = Diagram({
      pluginKey: "mermaid",
      name: "code_block",
      dark: false,
    });
    view = new EditorView(document.createElement("div"), {
      state: EditorState.create({ doc: parser.parse(md), plugins: [plugin] }),
    });
    // the first drawing is deferred after the mount
    await settle();
  });

  afterEach(() => {
    view.destroy();
  });

  test("draws each mermaid block", () => {
    expect(render).toHaveBeenCalledTimes(2);
    expect(
      view.dom.querySelectorAll(".mermaid-diagram-wrapper svg")
    ).toHaveLength(2);
  });

  test("editing other code does not draw the diagrams again", async () => {
    const drawn = [...view.dom.querySelectorAll(".mermaid-diagram-wrapper")];
    inCode(view, 1);
    view.dispatch(view.state.tr.insertText(" // more"));
    await settle();

    expect(render).toHaveBeenCalledTimes(2);
    expect([...view.dom.querySelectorAll(".mermaid-diagram-wrapper")]).toEqual(
      drawn
    );
  });

  test("editing a diagram draws this one only", async () => {
    const [, second] = view.dom.querySelectorAll(".mermaid-diagram-wrapper");
    inCode(view, 0);
    view.dispatch(view.state.tr.insertText(" B-->C;"));
    await settle();

    expect(render).toHaveBeenCalledTimes(3);
    const wrappers = view.dom.querySelectorAll(".mermaid-diagram-wrapper");
    expect(wrappers).toHaveLength(2);
    expect(wrappers[1]).toBe(second);
  });
});

describe("SMILES", () => {
  const draw = async (md: string) => {
    const view = new EditorView(document.createElement("div"), {
      state: EditorState.create({
        doc: parser.parse(md),
        plugins: [
          Diagram({ pluginKey: "smiles", name: "code_block", dark: true }),
        ],
      }),
    });
    await settle();
    return view;
  };

  test("draws a structure per line", async () => {
    const view = await draw("```smiles\nCCO\nC1=CC=CC=C1\n```");
    const wrapper = view.dom.querySelector(".smiles-diagram-wrapper");
    expect(wrapper?.querySelectorAll(":scope > svg")).toHaveLength(2);
    view.destroy();
  });

  test("shows the error of a wrong SMILES", async () => {
    const view = await draw("```smiles\nC1CC(\n```");
    expect(
      view.dom.querySelector(".smiles-diagram-wrapper")?.textContent
    ).toMatch(/^SMILES: .*parentheses/);
    view.destroy();
  });
});

describe("Diagram drawn by a renderer given", () => {
  const plantuml = "```plantuml\nA -> B\n```";

  const mount = (renderer: (code: string, dark: boolean) => Promise<string>) =>
    new EditorView(document.createElement("div"), {
      state: EditorState.create({
        doc: parser.parse(plantuml),
        plugins: [
          Diagram({
            pluginKey: "plantuml",
            name: "code_block",
            dark: true,
            render: renderer,
          }),
        ],
      }),
    });

  test("puts what it draws in its box", async () => {
    const renderer = vi.fn(
      async (code: string) => `<svg data-code="${code}"></svg>`
    );
    const view = mount(renderer);
    await settle();
    expect(renderer).toHaveBeenCalledWith("A -> B", true);
    const box = view.dom.querySelector(".rendered-diagram-wrapper");
    expect(box?.querySelector("svg")?.getAttribute("data-code")).toBe("A -> B");
    view.destroy();
  });

  test("draws again in the colors of a theme changed", async () => {
    const renderer = vi.fn(
      async (_: string, dark: boolean) => `<svg data-dark="${dark}"></svg>`
    );
    const view = mount(renderer);
    await settle();
    expect(renderer).toHaveBeenLastCalledWith("A -> B", true);

    view.dispatch(view.state.tr.setMeta(DIAGRAM_DARK, false));
    await settle();
    expect(renderer).toHaveBeenLastCalledWith("A -> B", false);
    const svgs = view.dom.querySelectorAll(".rendered-diagram-wrapper svg");
    expect(svgs).toHaveLength(1);
    expect(svgs[0].getAttribute("data-dark")).toBe("false");

    // the same theme told again: nothing drawn
    view.dispatch(view.state.tr.setMeta(DIAGRAM_DARK, false));
    await settle();
    expect(renderer).toHaveBeenCalledTimes(2);
    view.destroy();
  });

  test("shows the error", async () => {
    const view = mount(async () => {
      throw new Error("No plugin draws plantuml");
    });
    await settle();
    expect(
      view.dom.querySelector(".rendered-diagram-wrapper")?.textContent
    ).toBe("plantuml: No plugin draws plantuml");
    view.destroy();
  });

  // the decoration of the one before was taken for its own
  test("two diagrams side by side have their own drawings", async () => {
    render.mockClear();
    const view = new EditorView(document.createElement("div"), {
      state: EditorState.create({
        doc: parser.parse(
          "```mermaid\ngraph TD; A-->B;\n```\n\n```mermaid\ngraph TD; C-->D;\n```"
        ),
        plugins: [
          Diagram({ pluginKey: "mermaid", name: "code_block", dark: false }),
        ],
      }),
    });
    await settle();
    inCode(view, 1);
    view.dispatch(view.state.tr.insertText(" "));
    await settle();
    const ids = [...view.dom.querySelectorAll("svg")].map((svg) => svg.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    view.destroy();
  });
});
