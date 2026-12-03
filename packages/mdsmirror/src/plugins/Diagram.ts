import { Node } from "prosemirror-model";
import { Plugin, PluginKey, Transaction } from "prosemirror-state";
import { findBlockNodes } from "prosemirror-utils";
import { Decoration, DecorationSet } from "prosemirror-view";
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
  const clean = (sanitizeEchartsOption(raw) ?? {}) as Record<string, unknown>;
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

  // Find all blocks that represent diagrams
  const blocks: { node: Node; pos: number }[] = findBlockNodes(doc).filter(
    (item) =>
      names.includes(item.node.type.name) &&
      item.node.attrs.language === pluginKey
  );

  blocks.forEach((block, idx) => {
    const diagramDecorationPos = block.pos + block.node.nodeSize;
    const existingDecorations = pluginState.decorationSet.find(
      block.pos,
      diagramDecorationPos
    );

    // Attempt to find the existing diagramId from the decoration, or assign
    // a new one if none exists yet.
    let diagramId = existingDecorations[0]?.spec["diagramId"];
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
      render
        ? renderedWidget(visible, diagramId, block, dark, pluginKey, render)
        : pluginKey === "mermaid"
          ? mermaidWidget(visible, diagramId, block, dark, onSave)
          : pluginKey === "echarts"
            ? echartsWidget(visible, diagramId, block, dark, onSave)
            : pluginKey === "smiles"
              ? smilesWidget(visible, diagramId, block, dark, onSave)
              : abcWidget(visible, diagramId, block, dark, onSave),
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

const mermaidWidget =
  (
    visible: boolean,
    diagramId: string,
    block: any,
    dark: boolean,
    onSave?: SaveDiagram
  ) =>
  () => {
    const mainWrapper = document.createElement("div");
    const diagramWrapper = document.createElement("div");
    diagramWrapper.classList.add("mermaid-diagram-wrapper");
    mainWrapper.append(diagramWrapper);

    if (!visible) {
      mainWrapper.classList.add("diagram-hidden");
      return mainWrapper;
    }

    let disposed = false;
    (mainWrapper as HTMLElement & { __dispose?: () => void }).__dispose =
      () => {
        disposed = true;
      };

    const run = async () => {
      if (disposed) return;
      const module = await loadMermaid();
      if (disposed) return;
      const config: any = {
        startOnLoad: false,
        // the default, explicit: HTML in labels encoded, no click handlers
        securityLevel: "strict",
        htmlLabels: false,
        // no error diagram left in the page: the error is shown below
        suppressErrorRendering: true,
        fontFamily: "inherit",
        theme: dark ? "dark" : "default",
      };

      if (dark) {
        config.themeVariables = { darkMode: true };
      }

      module.default.initialize(config);
      const { svg } = await module.default.render(
        `mermaid-diagram-${diagramId}`,
        block.node.textContent
      );
      if (disposed) return;
      diagramWrapper.innerHTML = svg;

      if (onSave) {
        const saveDiagramButton = document.createElement("button");
        saveDiagramButton.innerText = "Save Diagram SVG";
        saveDiagramButton.type = "button";
        saveDiagramButton.classList.add("save-diagram-button");
        saveDiagramButton.addEventListener("click", () =>
          onSave(svg, "mermaid")
        );
        mainWrapper.append(saveDiagramButton);
      }
    };

    mermaidQueue = mermaidQueue.then(run, run).catch((error) => {
      if (disposed) return;
      console.error(error);
      // mermaid removes its error diagram once render rejects
      diagramWrapper.textContent = `Mermaid: ${error?.message ?? error}`;
    });

    return mainWrapper;
  };

const smilesWidget =
  (
    visible: boolean,
    _diagramId: string,
    block: any,
    dark: boolean,
    onSave?: SaveDiagram
  ) =>
  () => {
    const mainWrapper = document.createElement("div");
    const diagramWrapper = document.createElement("div");
    diagramWrapper.classList.add("smiles-diagram-wrapper");
    mainWrapper.append(diagramWrapper);

    if (!visible) {
      mainWrapper.classList.add("diagram-hidden");
      return mainWrapper;
    }

    let disposed = false;
    (mainWrapper as HTMLElement & { __dispose?: () => void }).__dispose =
      () => {
        disposed = true;
      };

    renderSmiles(block.node.textContent, dark)
      .then((svg) => {
        if (disposed) return;
        diagramWrapper.innerHTML = svg;

        if (onSave) {
          const saveDiagramButton = document.createElement("button");
          saveDiagramButton.innerText = "Save Structure SVG";
          saveDiagramButton.type = "button";
          saveDiagramButton.classList.add("save-diagram-button");
          // one file: the drawings of all the lines, side by side
          const svgs = [...diagramWrapper.querySelectorAll(":scope > svg")];
          saveDiagramButton.addEventListener("click", () =>
            onSave(svgs.length === 1 ? svg : combineSvgs(svgs), "smiles")
          );
          mainWrapper.append(saveDiagramButton);
        }
      })
      .catch((error) => {
        if (disposed) return;
        console.error(error);
        diagramWrapper.textContent = `SMILES: ${error?.message ?? error}`;
      });

    return mainWrapper;
  };

/** A code block drawn by the renderer given, e.g. by a plugin of the app */
const renderedWidget =
  (
    visible: boolean,
    _diagramId: string,
    block: any,
    dark: boolean,
    lang: string,
    render: CodeRenderer
  ) =>
  () => {
    const mainWrapper = document.createElement("div");
    const diagramWrapper = document.createElement("div");
    diagramWrapper.classList.add("rendered-diagram-wrapper");
    mainWrapper.append(diagramWrapper);

    if (!visible) {
      mainWrapper.classList.add("diagram-hidden");
      return mainWrapper;
    }

    let disposed = false;
    (mainWrapper as HTMLElement & { __dispose?: () => void }).__dispose =
      () => {
        disposed = true;
      };

    render(block.node.textContent, dark)
      .then((html) => {
        if (disposed) return;
        diagramWrapper.innerHTML = html;
      })
      .catch((error) => {
        if (disposed) return;
        console.error(error);
        diagramWrapper.textContent = `${lang}: ${error?.message ?? error}`;
      });

    return mainWrapper;
  };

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

const echartsWidget =
  (
    visible: boolean,
    diagramId: string,
    block: any,
    dark: boolean,
    onSave?: SaveDiagram
  ) =>
  () => {
    const mainWrapper = document.createElement("div");
    const diagramWrapper = document.createElement("div");
    diagramWrapper.classList.add("echarts-diagram-wrapper");
    diagramWrapper.setAttribute("id", `echarts-diagram-${diagramId}`);
    mainWrapper.append(diagramWrapper);

    if (!visible) {
      mainWrapper.classList.add("diagram-hidden");
      return mainWrapper;
    }

    let disposed = false;
    let chart: { dispose: () => void } | undefined;
    (mainWrapper as HTMLElement & { __dispose?: () => void }).__dispose =
      () => {
        disposed = true;
        chart?.dispose();
        chart = undefined;
      };

    loadEcharts()
      .then((Echartsjs) => {
        if (disposed) return;
        try {
          const text = block.node.textContent;
          const echartsData = hardenEchartsRoot(JSON.parse(text));
          const instance = Echartsjs.init(
            diagramWrapper,
            dark ? "dark" : undefined,
            {
              renderer: "svg",
              height: 600,
            }
          );
          chart = instance;
          instance.setOption(echartsData, true);

          if (onSave) {
            const saveDiagramButton = document.createElement("button");
            saveDiagramButton.innerText = "Save Echarts SVG";
            saveDiagramButton.type = "button";
            saveDiagramButton.classList.add("save-diagram-button");
            saveDiagramButton.addEventListener("click", () => {
              const echartsToSave = Echartsjs.init(
                null as unknown as HTMLElement,
                dark ? "dark" : undefined,
                { renderer: "svg", ssr: true, width: 800, height: 600 }
              );
              try {
                echartsToSave.setOption(echartsData, true);
                const svg = echartsToSave.renderToSVGString({
                  useViewBox: true,
                });
                onSave(svg || "", "echarts");
              } finally {
                echartsToSave.dispose();
              }
            });
            mainWrapper.append(saveDiagramButton);
          }
        } catch (error) {
          console.error(error);
          diagramWrapper.textContent = `ECharts: ${(error as Error)?.message ?? error}`;
        }
      })
      .catch((error) => {
        if (disposed) return;
        console.error(error);
        diagramWrapper.textContent = `ECharts: ${(error as Error)?.message ?? error}`;
      });

    return mainWrapper;
  };

const abcWidget =
  (
    visible: boolean,
    diagramId: string,
    block: any,
    _dark: boolean,
    onSave?: SaveDiagram
  ) =>
  () => {
    const mainWrapper = document.createElement("div");
    const diagramWrapper = document.createElement("div");
    diagramWrapper.classList.add("abcjs-diagram-wrapper");
    diagramWrapper.setAttribute("id", `abcjs-diagram-${diagramId}`);
    mainWrapper.append(diagramWrapper);
    if (!visible) {
      mainWrapper.classList.add("diagram-hidden");
      return mainWrapper;
    }

    let disposed = false;
    (mainWrapper as HTMLElement & { __dispose?: () => void }).__dispose =
      () => {
        disposed = true;
      };

    loadAbcjs()
      .then((ABCJS) => {
        if (disposed) return;
        try {
          const text = block.node.textContent;
          const visualObj = ABCJS.renderAbc(diagramWrapper, text, {});

          const audioWrapper = document.createElement("div");
          const audioId = `abcjs-audio-${diagramId}`;
          audioWrapper.setAttribute("id", audioId);
          audioWrapper.classList.add("abcjs-audio-wrapper");
          mainWrapper.append(audioWrapper);

          // add save button
          if (onSave) {
            const saveDiagramButton = document.createElement("button");
            saveDiagramButton.innerText = "Save Music Notation SVG";
            saveDiagramButton.type = "button";
            saveDiagramButton.classList.add("save-diagram-button");
            const svgElement = diagramWrapper.firstElementChild;
            if (svgElement) {
              svgElement.setAttribute("xmlns", "http://www.w3.org/2000/svg");
            }
            const svg = svgElement?.outerHTML;
            saveDiagramButton.addEventListener("click", () =>
              onSave(svg || "", "abc")
            );
            mainWrapper.append(saveDiagramButton);
          }

          if (ABCJS.synth.supportsAudio() && visualObj[0]) {
            const controlOptions = {
              displayPlay: true,
              displayProgress: true,
              displayClock: true,
            };
            const synthControl = new ABCJS.synth.SynthController();
            synthControl.load(audioWrapper, null, controlOptions);
            synthControl.disable(true);
            const midiBuffer = new ABCJS.synth.CreateSynth();
            midiBuffer
              .init({
                visualObj: visualObj[0],
                millisecondsPerMeasure: 800,
                options: { pan: [-0.5, 0.5] },
              })
              .then(() => {
                if (disposed) return;
                return synthControl.setTune(visualObj[0], true).then(() => {
                  if (disposed) return;
                  audioWrapper
                    .querySelector(".abcjs-inline-audio")
                    ?.classList.remove("disabled");
                  // workaroud play btn css issue
                  const playBtns = audioWrapper.querySelectorAll(".abcjs-btn");
                  for (const btn of Array.from(playBtns)) {
                    btn.textContent = ">|";
                  }
                });
              })
              .catch((error) => {
                console.error(error);
              });
          } else {
            console.warn("audio is not supported on this browser");
          }
        } catch (error) {
          console.error(error);
          diagramWrapper.textContent = `ABC: ${(error as Error)?.message ?? error}`;
        }
      })
      .catch((error) => {
        if (disposed) return;
        console.error(error);
        diagramWrapper.textContent = `ABC: ${(error as Error)?.message ?? error}`;
      });

    return mainWrapper;
  };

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
      init: (_, { doc }) => {
        const pluginState: PluginState = {
          decorationSet: DecorationSet.create(doc, []),
          diagramVisibility: {},
        };
        return pluginState;
      },
      apply: (
        transaction: Transaction,
        pluginState: PluginState,
        oldState,
        state
      ) => {
        const nodeName = state.selection.$head.parent.type.name;
        const previousNodeName = oldState.selection.$head.parent.type.name;
        const codeBlockChanged =
          transaction.docChanged &&
          (names.includes(nodeName) ||
            names.includes(previousNodeName) ||
            pluginState.decorationSet.find().length > 0 ||
            findBlockNodes(transaction.doc).some(
              (item) =>
                names.includes(item.node.type.name) &&
                item.node.attrs.language === pluginKey
            ));
        const ySyncEdit = !!transaction.getMeta("y-sync$");
        const diagramMeta = transaction.getMeta(pluginKey);
        const diagramToggled = diagramMeta?.toggleDiagram !== undefined;

        let workingState = pluginState;
        if (diagramToggled) {
          workingState = {
            ...pluginState,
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
          codeBlockChanged ||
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

        return {
          decorationSet: workingState.decorationSet.map(
            transaction.mapping,
            transaction.doc
          ),
          diagramVisibility: workingState.diagramVisibility,
        };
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
          if (!view.isDestroyed) {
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
