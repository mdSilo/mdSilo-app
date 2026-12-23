import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { parser } from "../server";
import Diagram from "./Diagram";

const destroy = vi.fn();
let loaded: (() => void) | undefined;
vi.mock("abcjs", () => ({
  renderAbc: () => [{}],
  synth: {
    supportsAudio: () => true,
    SynthController: class {
      load() {}
      disable() {}
      setTune = () => new Promise<void>((resolve) => (loaded = resolve));
      destroy = destroy;
    },
    CreateSynth: class {
      init = async () => undefined;
    },
  },
}));
const chart = {
  setOption: vi.fn(() => {
    throw new Error("wrong option");
  }),
  dispose: vi.fn(),
};
vi.mock("echarts", () => ({ init: () => chart }));

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const show = async (lang: string, code: string) => {
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({
      doc: parser.parse(`\`\`\`${lang}\n${code}\n\`\`\``),
      plugins: [Diagram({ pluginKey: lang, name: "code_block", dark: false })],
    }),
  });
  await settle();
  return view;
};

test("the sound of a score stops when it goes", async () => {
  const view = await show("abcjs", "X:1\nK:C\nCDE|");
  expect(loaded).toBeDefined();
  expect(destroy).not.toHaveBeenCalled();
  view.destroy();
  expect(destroy).toHaveBeenCalledTimes(1);
  // loaded only then: once more
  loaded!();
  await settle();
  expect(destroy).toHaveBeenCalledTimes(2);
});

test("a chart which can not be drawn is disposed, its error shown", async () => {
  const view = await show("echarts", "{}");
  expect(chart.dispose).toHaveBeenCalledTimes(1);
  expect(view.dom.textContent).toContain("wrong option");
  view.destroy();
  expect(chart.dispose).toHaveBeenCalledTimes(1);

  const list = await show("echarts", "[]");
  expect(list.dom.textContent).toContain("must be a JSON object");
  list.destroy();
});
