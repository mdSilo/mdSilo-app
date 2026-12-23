import { Node } from "prosemirror-model";
import { Plugin, PluginKey, Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { refractor } from "refractor/core";
import findCodeBlocks, { sameNodes } from "../core/queries/findCodeBlocks";

export const LANGUAGES = {
  none: "None", // additional entry to disable highlighting
  mermaid: "Mermaid",
  echarts: "Echarts",
  abcjs: "ABC Notation",
  smiles: "SMILES",
  bash: "Bash",
  css: "CSS",
  clike: "C",
  cpp: "C++",
  csharp: "C#",
  elixir: "Elixir",
  go: "Go",
  markup: "HTML",
  objectivec: "Objective-C",
  java: "Java",
  javascript: "JavaScript",
  json: "JSON",
  kotlin: "Kotlin",
  lua: "Lua",
  perl: "Perl",
  php: "PHP",
  powershell: "Powershell",
  python: "Python",
  r: "R",
  ruby: "Ruby",
  rust: "Rust",
  sql: "SQL",
  swift: "Swift",
  typescript: "TypeScript",
  yaml: "YAML",
};

/** The hast nodes refractor highlights a code block into */
type RefractorNode = ReturnType<typeof refractor.highlight>["children"][number];

/** A highlighted range, relative to the start of the code */
type Highlight = { from: number; to: number; className: string };

/** The highlighting of a code block, wherever it is in the doc */
type BlockHighlight = {
  highlights: Highlight[];
  lineNumbers?: { text: string; gutterWidth: number; lineCount: number };
};

/** Flatten the highlighted tree into the ranges of text with classes */
function collectHighlights(
  nodes: RefractorNode[],
  classNames: string[],
  out: Highlight[],
  offset: number
): number {
  for (const node of nodes) {
    if (node.type === "element") {
      const className = (node.properties.className || []) as string[];
      offset = collectHighlights(
        node.children,
        [...classNames, ...className],
        out,
        offset
      );
    } else if (node.type === "text") {
      const to = offset + node.value.length;
      if (classNames.length) {
        out.push({ from: offset, to, className: classNames.join(" ") });
      }
      offset = to;
    }
  }
  return offset;
}

function highlightBlock(
  node: Node,
  language: string,
  lineNumbers?: boolean
): BlockHighlight {
  const code = node.textContent;
  const highlights: Highlight[] = [];
  collectHighlights(
    refractor.highlight(code, language).children,
    [],
    highlights,
    0
  );

  if (!lineNumbers) {
    return { highlights };
  }
  const lineCount = (code.match(/\n/g) || []).length + 1;
  const gutterWidth = String(lineCount).length;
  const text = Array.from({ length: lineCount }, (_, i) =>
    `${i + 1}`.padStart(gutterWidth, " ")
  ).join(" \n");
  return { highlights, lineNumbers: { text, gutterWidth, lineCount } };
}

type DecorProps = {
  /** The prosemirror document */
  doc: Node;
  /** The node name(s). */
  name: string | string[];
  /** Whether to include line numbers */
  lineNumbers?: boolean;
  /**
   * The highlighting of the code blocks by node: the nodes not changed by a
   * transaction are the same objects, wherever they moved to
   */
  cache: WeakMap<Node, BlockHighlight>;
};

export function getDecorations({ doc, name, lineNumbers, cache }: DecorProps) {
  const names = Array.isArray(name) ? name : [name];
  const decorations: Decoration[] = [];

  for (const { node, pos } of findCodeBlocks(doc)) {
    const language = node.attrs.language;
    if (
      !names.includes(node.type.name) ||
      !language ||
      language === "none" ||
      !refractor.registered(language)
    ) {
      continue;
    }

    let block = cache.get(node);
    if (!block) {
      block = highlightBlock(node, language, lineNumbers);
      cache.set(node, block);
    }

    const start = pos + 1;
    for (const { from, to, className } of block.highlights) {
      decorations.push(
        Decoration.inline(start + from, start + to, { class: className })
      );
    }
    if (block.lineNumbers) {
      const { text, gutterWidth, lineCount } = block.lineNumbers;
      decorations.push(
        Decoration.node(
          pos,
          pos + node.nodeSize,
          {
            "data-line-numbers": `${text} `,
            style: `--line-number-gutter-width: ${gutterWidth};`,
          },
          { key: `line-${lineCount}-gutter` }
        )
      );
    }
  }

  return DecorationSet.create(doc, decorations);
}

export default function Prism({
  name,
  lineNumbers,
}: {
  name: string | string[];
  lineNumbers?: boolean;
}) {
  let highlighted = false;
  const cache = new WeakMap<Node, BlockHighlight>();

  return new Plugin({
    key: new PluginKey("prism"),
    state: {
      init: () => {
        // a new state, e.g. of a new value: highlighted after it is shown
        highlighted = false;
        return DecorationSet.empty;
      },
      apply: (transaction: Transaction, decorationSet, oldState) => {
        // wherever the edit is from: typing, a paste, a command
        const codeBlockChanged =
          transaction.docChanged &&
          !sameNodes(
            findCodeBlocks(oldState.doc),
            findCodeBlocks(transaction.doc)
          );
        const ySyncEdit = !!transaction.getMeta("y-sync$");

        if (!highlighted || codeBlockChanged || ySyncEdit) {
          highlighted = true;
          return getDecorations({
            doc: transaction.doc,
            name,
            lineNumbers,
            cache,
          });
        }

        return decorationSet.map(transaction.mapping, transaction.doc);
      },
    },
    view: (view) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (!highlighted) {
        // we don't highlight code blocks on the first render as part of mounting
        // as it's expensive (relative to the rest of the document). Instead let
        // it render un-highlighted and then trigger a defered render of Prism
        // by updating the plugins metadata
        timer = setTimeout(() => {
          timer = undefined;
          // any transaction before has done it
          if (!highlighted && !view.isDestroyed) {
            view.dispatch(view.state.tr.setMeta("prism", { loaded: true }));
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
        return this.getState(state);
      },
    },
  });
}
