import { Node } from "prosemirror-model";
import { Plugin, PluginKey, Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import findCodeBlocks from "../core/queries/findCodeBlocks";
import { renderSmiles } from "../lib/smiles";

type PluginState = {
  decorationSet: DecorationSet;
  diagramVisibility: Record<string, boolean>;
};

type SaveDiagram = (svg: string, ty: string) => void;

/** Draws a code block of a language not drawn here, as SVG or HTML, safe to insert */
export type CodeRenderer = (code: string, dark: boolean) => Promise<string>;

/**
 * The meta of a transaction telling the diagrams the theme is now dark
 * (true) or light (false): they are drawn again in its colors.
 */
export const DIAGRAM_DARK = "diagramDark";

// the libraries are loaded on the first diagram of their kind, once
let mermaidModule: Promise<typeof import("mermaid")> | undefined;
let echartsModule: Promise<typeof import("echarts")> | undefined;
let abcjsModule: Promise<typeof import("abcjs")> | undefined;
const loadMermaid = () => (mermaidModule ??= import("mermaid"));
const loadEcharts = () => (echartsModule ??= import("echarts"));
const loadAbcjs = () => (abcjsModule ??= import("abcjs"));

// Mermaid stores theme/security config globally; serialize initialize+render.
let mermaidQueue: Promise<unknown> = Promise.resolve();
let diagramSeq = 0;

function sanitizeEchartsOption(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeEchartsOption(item, depth + 1));
  }
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (k === "dataView") continue;
    if ((k === "link" || k === "sublink") && typeof v === "string") {
      if (!/^https?:\/\//i.test(v.trim())) continue;
    }
    if (k === "formatter" && typeof v === "string") {
      // Keep plain template strings, strip any HTML tags
      out[k] = v.replace(/[<>]/g, "");
      continue;
    }
    out[k] = sanitizeEchartsOption(v, depth + 1);
  }
  return out;
}

function hardenEchartsRoot(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("the option must be a JSON object");
  }
  const clean = sanitizeEchartsOption(raw) as Record<string, unknown>;
  if (Array.isArray(clean.tooltip)) {
    clean.tooltip = clean.tooltip.map((t) =>
      t && typeof t === "object"
        ? { ...(t as Record<string, unknown>), renderMode: "richText" }
        : t
    );
  } else if (clean.tooltip && typeof clean.tooltip === "object") {
    clean.tooltip = {
      ...(clean.tooltip as Record<string, unknown>),
      renderMode: "richText",
    };
  } else {
    clean.tooltip = { renderMode: "richText" };
  }
  return clean;
}

type StateProps = {
  doc: Node;
  names: string[];
  dark: boolean;
  pluginState: PluginState;
  pluginKey: string; // 'mermaid' | 'echarts' | 'abcjs' | 'smiles', or one of render
  onSave?: SaveDiagram;
  render?: CodeRenderer;
};

function getNewState({
  doc,
  names,
  dark,
  pluginState,
  pluginKey,
  onSave,
  render,
}: StateProps) {
  const decorations: Decoration[] = [];
  const nextVisibility: Record<string, boolean> = {
    ...pluginState.diagramVisibility,
  };

  const drawing = render
    ? rendered(pluginKey, render)
    : (DRAWINGS[pluginKey] ?? DRAWINGS.abcjs);

  // Find all blocks that represent diagrams
  const blocks = findCodeBlocks(doc).filter(
    ({ node }) =>
      names.includes(node.type.name) && node.attrs.language === pluginKey
  );

  blocks.forEach((block, idx) => {
    const diagramDecorationPos = block.pos + block.node.nodeSize;
    // Attempt to find the existing diagramId from the decoration, or assign
    // a new one if none exists yet. Of this very block: those of the blocks
    // next to it are found too.
    let diagramId = pluginState.decorationSet
      .find(block.pos, diagramDecorationPos)
      .find(({ from, to }) => from === block.pos && to === diagramDecorationPos)
      ?.spec["diagramId"];
    if (diagramId === undefined) {
      diagramId = `${pluginKey}-${Date.now()}-${++diagramSeq}-${idx}`;
    }

    // Make the diagram visible by default if it contains source code
    if (nextVisibility[diagramId] === undefined) {
      nextVisibility[diagramId] = !!block.node.textContent;
    }

    const visible = nextVisibility[diagramId] !== false;
    const diagramDecoration = Decoration.widget(
      block.pos + block.node.nodeSize,
      () =>
        diagramWidget(drawing, {
          visible,
          diagramId,
          code: block.node.textContent,
          dark,
          onSave,
        }),
      {
        diagramId,
        // what the widget is drawn from: keep the drawn diagram while it is
        // the same, instead of drawing all of them again on every edit; drawn
        // again in the colors of a theme of the other kind
        key: `${diagramId}:${visible}:${dark ? "dark" : "light"}:${block.node.textContent}`,
        // kept with its code block: a block inserted right after it, like the
        // trailing paragraph at the end of the note, goes below the diagram
        side: -1,
        destroy: (dom) => {
          const cleanup = (dom as HTMLElement & { __dispose?: () => void })
            ?.__dispose;
          if (cleanup) cleanup();
        },
      }
    );

    const attributes: Record<string, string> = {
      "data-diagram-id": "" + diagramId,
    };
    if (visible) {
      attributes["class"] = "code-hidden";
    }

    const diagramIdDecoration = Decoration.node(
      block.pos,
      block.pos + block.node.nodeSize,
      attributes,
      { diagramId }
    );

    decorations.push(diagramDecoration);
    decorations.push(diagramIdDecoration);
  });

  return {
    decorationSet: DecorationSet.create(doc, decorations),
    diagramVisibility: nextVisibility,
  };
}

type DrawContext = {
  code: string;
  dark: boolean;
  diagramId: string;
  /** the box of the diagram */
  box: HTMLElement;
  /** around the box, the save button... */
  wrapper: HTMLElement;
  /** whether the widget is gone: nothing to draw any more */
  isDisposed: () => boolean;
  /** what to do when the widget goes */
  onDispose: (cleanup: () => void) => void;
  /** adds the button to save the SVG given, if the editor can */
  addSaveButton: (title: string, type: string, svgOf: () => string) => void;
};

/** How to draw the diagrams of a language; an error is shown in the box */
type Drawing = {
  className: string;
  /** the id of the box, if it has one */
  boxId?: string;
  /** shown before the error */
  label: string;
  draw: (context: DrawContext) => Promise<void>;
};

/** The element of a diagram, drawn later; an empty one if not visible */
function diagramWidget(
  { className, boxId, label, draw }: Drawing,
  {
    visible,
    diagramId,
    code,
    dark,
    onSave,
  }: {
    visible: boolean;
    diagramId: string;
    code: string;
    dark: boolean;
    onSave?: SaveDiagram;
  }
): HTMLElement {
  const wrapper: HTMLElement & { __dispose?: () => void } =
    document.createElement("div");
  const box = document.createElement("div");
  box.classList.add(className);
  if (boxId) box.id = `${boxId}-${diagramId}`;
  wrapper.append(box);

  if (!visible) {
    wrapper.classList.add("diagram-hidden");
    return wrapper;
  }

  let disposed = false;
  let cleanup: (() => void) | undefined;
  wrapper.__dispose = () => {
    disposed = true;
    cleanup?.();
    cleanup = undefined;
  };

  draw({
    code,
    dark,
    diagramId,
    box,
    wrapper,
    isDisposed: () => disposed,
    onDispose: (f) => {
      cleanup = f;
    },
    addSaveButton: (title, type, svgOf) => {
      if (!onSave) return;
      const button = document.createElement("button");
      button.innerText = title;
      button.type = "button";
      button.classList.add("save-diagram-button");
      button.addEventListener("click", () => onSave(svgOf(), type));
      wrapper.append(button);
    },
  }).catch((error) => {
    if (disposed) return;
    console.error(error);
    box.textContent = `${label}: ${error?.message ?? error}`;
  });

  return wrapper;
}

const mermaid: Drawing = {
  className: "mermaid-diagram-wrapper",
  label: "Mermaid",
  draw: ({ code, dark, diagramId, box, isDisposed, addSaveButton }) => {
    const run = async () => {
      if (isDisposed()) return;
      const module = await loadMermaid();
      if (isDisposed()) return;
      module.default.initialize({
        startOnLoad: false,
        // the default, explicit: HTML in labels encoded, no click handlers
        securityLevel: "strict",
        // no error diagram left in the page: the error is shown in the box
        suppressErrorRendering: true,
        // the one of the note, by name: mermaid measures the labels on a
        // canvas, which knows no "inherit", and would make the boxes too small
        fontFamily: getComputedStyle(box).fontFamily || "sans-serif",
        theme: dark ? "dark" : "default",
        ...(dark ? { themeVariables: { darkMode: true } } : {}),
      });
      const { svg } = await module.default.render(
        `mermaid-diagram-${diagramId}`,
        code
      );
      if (isDisposed()) return;
      box.innerHTML = svg;
      addSaveButton("Save Diagram SVG", "mermaid", () => svg);
    };
    // after the one before, drawn or not
    const drawn = mermaidQueue.then(run, run);
    mermaidQueue = drawn;
    return drawn;
  },
};

const smiles: Drawing = {
  className: "smiles-diagram-wrapper",
  label: "SMILES",
  draw: async ({ code, dark, box, isDisposed, addSaveButton }) => {
    const svg = await renderSmiles(code, dark);
    if (isDisposed()) return;
    box.innerHTML = svg;
    // one file: the drawings of all the lines, side by side
    const svgs = [...box.querySelectorAll(":scope > svg")];
    addSaveButton("Save Structure SVG", "smiles", () =>
      svgs.length === 1 ? svg : combineSvgs(svgs)
    );
  },
};

/** A code block drawn by the renderer given, e.g. by a plugin of the app */
const rendered = (lang: string, render: CodeRenderer): Drawing => ({
  className: "rendered-diagram-wrapper",
  label: lang,
  draw: async ({ code, dark, box, isDisposed }) => {
    const html = await render(code, dark);
    if (!isDisposed()) box.innerHTML = html;
  },
});

/** Drawings, side by side in one SVG, at the size they are drawn. */
function combineSvgs(svgs: Element[]): string {
  let x = 0;
  let height = 0;
  const parts = svgs.map((svg) => {
    const { style } = svg as SVGSVGElement;
    const w = parseFloat(style.width) || 0;
    const h = parseFloat(style.height) || 0;
    const part = svg.cloneNode(true) as Element;
    part.removeAttribute("style");
    part.setAttribute("x", `${x}`);
    part.setAttribute("width", `${w}`);
    part.setAttribute("height", `${h}`);
    x += w;
    height = Math.max(height, h);
    return part.outerHTML;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${x}" height="${height}" viewBox="0 0 ${x} ${height}">${parts.join("")}</svg>`;
}

const echarts: Drawing = {
  className: "echarts-diagram-wrapper",
  boxId: "echarts-diagram",
  label: "ECharts",
  draw: async ({ code, dark, box, isDisposed, onDispose, addSaveButton }) => {
    const { init } = await loadEcharts();
    if (isDisposed()) return;
    const option = hardenEchartsRoot(JSON.parse(code));
    const theme = dark ? "dark" : undefined;
    const chart = init(box, theme, { renderer: "svg", height: 600 });
    try {
      chart.setOption(option, true);
    } catch (error) {
      chart.dispose();
      throw error;
    }
    onDispose(() => chart.dispose());

    addSaveButton("Save Echarts SVG", "echarts", () => {
      const toSave = init(null as unknown as HTMLElement, theme, {
        renderer: "svg",
        ssr: true,
        width: 800,
        height: 600,
      });
      try {
        toSave.setOption(option, true);
        return toSave.renderToSVGString({ useViewBox: true }) || "";
      } finally {
        toSave.dispose();
      }
    });
  },
};

const abcjs: Drawing = {
  className: "abcjs-diagram-wrapper",
  boxId: "abcjs-diagram",
  label: "ABC",
  draw: async ({
    code,
    diagramId,
    box,
    wrapper,
    isDisposed,
    onDispose,
    addSaveButton,
  }) => {
    const ABCJS = await loadAbcjs();
    if (isDisposed()) return;
    const visualObj = ABCJS.renderAbc(box, code, {});

    const audioWrapper = document.createElement("div");
    audioWrapper.id = `abcjs-audio-${diagramId}`;
    audioWrapper.classList.add("abcjs-audio-wrapper");
    wrapper.append(audioWrapper);

    const svgElement = box.firstElementChild;
    svgElement?.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const svg = svgElement?.outerHTML ?? "";
    addSaveButton("Save Music Notation SVG", "abc", () => svg);

    if (!ABCJS.synth.supportsAudio() || !visualObj[0]) {
      console.warn("audio is not supported on this browser");
      return;
    }
    // `destroy` is missing in the types of abcjs
    const synthControl = new ABCJS.synth.SynthController() as InstanceType<
      typeof ABCJS.synth.SynthController
    > & { destroy: () => void };
    // it would play on
    onDispose(() => synthControl.destroy());
    // a variable: `displayClock` is missing in the types of abcjs
    const controlOptions = {
      displayPlay: true,
      displayProgress: true,
      displayClock: true,
    };
    synthControl.load(audioWrapper, null, controlOptions);
    synthControl.disable(true);
    // the score is drawn: without its sound, it is still shown
    try {
      await new ABCJS.synth.CreateSynth().init({
        visualObj: visualObj[0],
        millisecondsPerMeasure: 800,
        options: { pan: [-0.5, 0.5] },
      });
      if (isDisposed()) return;
      await synthControl.setTune(visualObj[0], true);
      if (isDisposed()) {
        // loaded once more meanwhile
        synthControl.destroy();
        return;
      }
      audioWrapper
        .querySelector(".abcjs-inline-audio")
        ?.classList.remove("disabled");
      // workaroud play btn css issue
      audioWrapper.querySelectorAll(".abcjs-btn").forEach((btn) => {
        btn.textContent = ">|";
      });
    } catch (error) {
      // gone while it was loaded
      if (!isDisposed()) console.error(error);
    }
  },
};

const DRAWINGS: Record<string, Drawing> = { mermaid, echarts, abcjs, smiles };

type PluginProps = {
  pluginKey: string;
  name: string | string[];
  dark: boolean;
  onSave?: SaveDiagram;
  render?: CodeRenderer;
};

export default function Diagram({
  pluginKey,
  name,
  dark,
  onSave,
  render,
}: PluginProps) {
  const names = Array.isArray(name) ? name : [name];
  let diagramShown = false;
  // the theme changes after the plugin is made: told by a transaction
  let isDark = dark;

  return new Plugin<PluginState>({
    key: new PluginKey(pluginKey),
    state: {
      init: () => {
        // a new state, e.g. of a new value: drawn after it is shown
        diagramShown = false;
        return { decorationSet: DecorationSet.empty, diagramVisibility: {} };
      },
      apply: (transaction: Transaction, pluginState: PluginState) => {
        const ySyncEdit = !!transaction.getMeta("y-sync$");
        const diagramMeta = transaction.getMeta(pluginKey);
        const diagramToggled = diagramMeta?.toggleDiagram !== undefined;

        // where the blocks are now, to know them by their decorations
        let workingState = transaction.docChanged
          ? {
              ...pluginState,
              decorationSet: pluginState.decorationSet.map(
                transaction.mapping,
                transaction.doc
              ),
            }
          : pluginState;
        if (diagramToggled) {
          workingState = {
            ...workingState,
            diagramVisibility: {
              ...pluginState.diagramVisibility,
              [diagramMeta.toggleDiagram]:
                !pluginState.diagramVisibility[diagramMeta.toggleDiagram],
            },
          };
        }

        const darkMeta = transaction.getMeta(DIAGRAM_DARK);
        const themeChanged =
          typeof darkMeta === "boolean" && darkMeta !== isDark;
        if (themeChanged) isDark = darkMeta;

        if (
          !diagramShown ||
          transaction.docChanged ||
          diagramToggled ||
          ySyncEdit ||
          themeChanged
        ) {
          diagramShown = true;
          return getNewState({
            doc: transaction.doc,
            names,
            dark: isDark,
            pluginState: workingState,
            pluginKey,
            onSave,
            render,
          });
        }

        return pluginState;
      },
    },
    view: (view) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (!diagramShown) {
        // we don't draw diagrams on code blocks on the first render as part of mounting
        // as it's expensive (relative to the rest of the document). Instead let
        // it render without a diagram and then trigger a defered render of Diagram
        // by updating the plugins metadata
        timer = setTimeout(() => {
          timer = undefined;
          // any transaction before has done it
          if (!diagramShown && !view.isDestroyed) {
            view.dispatch(view.state.tr.setMeta(pluginKey, { loaded: true }));
          }
        }, 10);
      }
      return {
        destroy() {
          if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
          }
        },
      };
    },
    props: {
      decorations(state) {
        return this.getState(state)?.decorationSet;
      },
    },
  });
}
