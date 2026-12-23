// TODO: use codemirror
import copy from "copy-to-clipboard";
import type { Token } from "markdown-it";
import { textblockTypeInputRule } from "prosemirror-inputrules";
import {
  NodeSpec,
  NodeType,
  Schema,
  Node as ProsemirrorNode,
} from "prosemirror-model";
import { EditorState, Selection } from "prosemirror-state";
import { refractor } from "refractor/core";
import bash from "refractor/bash";
import cpp from "refractor/cpp";
import clike from "refractor/clike";
import csharp from "refractor/csharp";
import css from "refractor/css";
import elixir from "refractor/elixir";
import go from "refractor/go";
import java from "refractor/java";
import javascript from "refractor/javascript";
import json from "refractor/json";
import kotlin from "refractor/kotlin";
import lua from "refractor/lua";
import markup from "refractor/markup";
import objectivec from "refractor/objectivec";
import perl from "refractor/perl";
import php from "refractor/php";
import powershell from "refractor/powershell";
import python from "refractor/python";
import r from "refractor/r";
import ruby from "refractor/ruby";
import rust from "refractor/rust";
import sql from "refractor/sql";
import swift from "refractor/swift";
import typescript from "refractor/typescript";
import yaml from "refractor/yaml";

import toggleBlockType from "../core/commands/toggleBlockType";
import { MarkdownSerializerState } from "../core/mdSerializer";
import Diagram from "../plugins/Diagram";
import Prism, { LANGUAGES } from "../plugins/Prism";
import isInCode from "../core/queries/isInCode";
import { Dispatch } from "../types";
import { languageName, languageOf } from "../lib/codeLanguage";
import Node from "./Node";

const DEFAULT_LANGUAGE = "javascript";
/** The languages of the code blocks drawn: a toggle between code and picture */
const DIAGRAM_LANGUAGES = ["mermaid", "echarts", "abcjs", "smiles"];

[
  bash,
  css,
  clike,
  cpp,
  csharp,
  elixir,
  go,
  java,
  javascript,
  json,
  kotlin,
  lua,
  markup,
  objectivec,
  perl,
  php,
  python,
  powershell,
  r,
  ruby,
  rust,
  sql,
  swift,
  typescript,
  yaml,
].forEach(refractor.register);

export default class CodeFence extends Node {
  constructor(options: Record<string, any> = { dark: false }) {
    super(options);
  }

  /** the languages drawn by the renderers given, besides the built-in diagrams */
  get renderedLanguages(): string[] {
    return Object.keys(this.options.codeRenderers ?? {}).filter(
      (lang) => !DIAGRAM_LANGUAGES.includes(lang)
    );
  }

  get diagramLanguages() {
    return [...DIAGRAM_LANGUAGES, ...this.renderedLanguages];
  }

  get languageOptions() {
    const extra = this.renderedLanguages
      .filter((lang) => !(lang in LANGUAGES))
      .map((lang) => [lang, lang]);
    return [...Object.entries(LANGUAGES), ...extra];
  }

  get name() {
    return "code_fence";
  }

  get schema(): NodeSpec {
    return {
      attrs: {
        language: {
          default: DEFAULT_LANGUAGE,
        },
      },
      content: "text*",
      marks: "",
      group: "block",
      code: true,
      defining: true,
      draggable: false,
      parseDOM: [
        {
          tag: "pre",
          preserveWhitespace: "full",
          // not told: none, rather than the default of a new block
          getAttrs: (dom) => ({ language: languageOf(dom) ?? "" }),
        },
        {
          tag: ".code-block",
          preserveWhitespace: "full",
          contentElement: "code",
          getAttrs: (dom: HTMLDivElement) => {
            // a page may have the same class for its own: without a `code`
            // there is no content to read
            if (!dom.querySelector("code")) return false;
            const pre = dom.querySelector("pre");
            return {
              language: dom.dataset.language ?? (pre && languageOf(pre)) ?? "",
            };
          },
        },
      ],
      toDOM: (node) => {
        let actions: any;
        if (typeof document !== "undefined") {
          const copy = document.createElement("button");
          copy.innerText = "Copy";
          copy.type = "button";
          copy.addEventListener("click", this.handleCopyToClipboard);

          const select = document.createElement("select");
          const options = this.languageOptions.map(([key, label]) => [
            key === "none" ? "" : key,
            label,
          ]);
          // as written, or by its other name: `js`; one not in the list too
          const written: string = node.attrs.language ?? "";
          const names = [written, languageName(written)];
          const shown = names.find((name) =>
            options.some(([value]) => value === name)
          );
          if (shown === undefined) options.push([written, written]);
          options.forEach(([value, label]) => {
            const option = document.createElement("option");
            option.value = value;
            option.innerText = label;
            option.selected = value === (shown ?? written);
            select.appendChild(option);
          });
          select.addEventListener("change", this.handleLanguageChange);

          actions = document.createElement("div");
          actions.className = "code-actions";
          actions.appendChild(select);
          actions.appendChild(copy);

          // For the diagram language we add an extra button to toggle between
          // source code and a rendered diagram view.
          const lang = node.attrs.language;
          if (this.diagramLanguages.includes(lang)) {
            const showSourceButton = document.createElement("button");
            showSourceButton.innerText = "Source";
            showSourceButton.type = "button";
            showSourceButton.classList.add("show-source-button");
            showSourceButton.addEventListener("click", (e: InputEvent) =>
              this.handleToggleDiagram(e, lang)
            );
            actions.prepend(showSourceButton);

            const showDiagramButton = document.createElement("button");
            showDiagramButton.innerText = "Diagram";
            showDiagramButton.type = "button";
            showDiagramButton.classList.add("show-diagram-button");
            showDiagramButton.addEventListener("click", (e: InputEvent) =>
              this.handleToggleDiagram(e, lang)
            );
            actions.prepend(showDiagramButton);
          }
        }

        return [
          "div",
          {
            class: `code-block ${
              this.options.showLineNumber ? "with-line-numbers" : ""
            }`,
            "data-language": node.attrs.language,
          },
          ...(actions ? [["div", { contentEditable: "false" }, actions]] : []),
          ["pre", ["code", { spellCheck: "false" }, 0]],
        ];
      },
    };
  }

  commands({ type, schema }: { type: NodeType; schema: Schema }) {
    return {
      code_block: (attrs: Record<string, any>) => {
        return toggleBlockType(type, schema.nodes.paragraph, {
          language: DEFAULT_LANGUAGE,
          ...attrs,
        });
      },
    };
  }

  keys({ type, schema }: { type: NodeType; schema: Schema }) {
    return {
      "Alt-.": toggleBlockType(type, schema.nodes.paragraph),
      "Shift-Enter": (state: EditorState, dispatch: Dispatch) => {
        if (!isInCode(state)) {
          return false;
        }
        const { tr, selection } = state;
        const text = selection?.$anchor?.nodeBefore?.text;
        let newText = "\n";

        if (text) {
          const splitByNewLine = text.split("\n");
          const offset =
            splitByNewLine[splitByNewLine.length - 1].search(/\S|$/);
          newText += " ".repeat(offset);
        }

        dispatch(tr.insertText(newText, selection.from, selection.to));
        return true;
      },
      Tab: (state: EditorState, dispatch: Dispatch) => {
        if (!isInCode(state)) {
          return false;
        }

        const { tr, selection } = state;
        dispatch(tr.insertText("  ", selection.from, selection.to));
        return true;
      },
    };
  }

  handleCopyToClipboard = (event: MouseEvent) => {
    const { view } = this.editor;
    const element = event.target;
    if (!(element instanceof HTMLButtonElement)) {
      return;
    }
    const { top, left } = element.getBoundingClientRect();
    const result = view.posAtCoords({ top, left });

    if (result) {
      const pos = result.inside >= 0 ? result.inside : result.pos;
      const node = view.state.doc.nodeAt(pos);
      if (node) {
        copy(node.textContent);
      }
    }
  };

  handleLanguageChange = (event: InputEvent) => {
    const { view } = this.editor;
    const { tr } = view.state;
    const element = event.currentTarget;
    if (!(element instanceof HTMLSelectElement)) {
      return;
    }

    const { top, left } = element.getBoundingClientRect();
    const result = view.posAtCoords({ top, left });

    if (result) {
      const language = element.value;
      const transaction = tr
        .setSelection(Selection.near(view.state.doc.resolve(result.inside)))
        .setNodeMarkup(result.inside, undefined, { language });

      view.dispatch(transaction);
    }
  };

  handleToggleDiagram = (event: InputEvent, lang: string) => {
    const { view } = this.editor;
    const { tr } = view.state;
    const element = event.currentTarget;
    if (!(element instanceof HTMLButtonElement)) {
      return;
    }

    const { top, left } = element.getBoundingClientRect();
    const result = view.posAtCoords({ top, left });

    if (!result) {
      return;
    }

    const diagramId = element
      .closest(".code-block")
      ?.getAttribute("data-diagram-id");
    if (!diagramId) {
      return;
    }

    const transaction = tr.setMeta(lang, { toggleDiagram: diagramId });
    view.dispatch(transaction);
  };

  get plugins() {
    const codeNames = ["code_fence", "code_block"];
    return [
      Prism({ name: codeNames, lineNumbers: this.options.showLineNumber }),
      ...DIAGRAM_LANGUAGES.map((pluginKey) =>
        Diagram({
          pluginKey,
          name: codeNames,
          dark: this.options.dark,
          onSave: this.options.onSaveDiagram,
        })
      ),
      ...this.renderedLanguages.map((pluginKey) =>
        Diagram({
          pluginKey,
          name: codeNames,
          dark: this.options.dark,
          render: this.options.codeRenderers[pluginKey],
        })
      ),
    ];
  }

  inputRules({ type }: { type: NodeType }) {
    return [
      textblockTypeInputRule(/^```$/, type, () => ({
        language: DEFAULT_LANGUAGE,
      })),
    ];
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    const content = node.textContent;
    let maxTicks = 2;
    for (const m of content.matchAll(/`+/g)) {
      if (m[0].length > maxTicks) maxTicks = m[0].length;
    }
    const fence = "`".repeat(maxTicks + 1);
    state.write(fence + (node.attrs.language || "") + "\n");
    state.text(content, false);
    state.ensureNewLine();
    state.write(fence);
    state.closeBlock(node);
  }

  get markdownToken() {
    return "fence";
  }

  parseMarkdown() {
    return {
      block: "code_block",
      getAttrs: (tok: Token) => ({ language: tok.info }),
    };
  }
}
