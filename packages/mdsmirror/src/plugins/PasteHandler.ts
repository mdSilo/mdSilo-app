import { toggleMark } from "prosemirror-commands";
import { Fragment, Node, Slice } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { isInTable } from "prosemirror-tables";
import Extension from "../core/Extension";
import isMarkdown from "../core/queries/isMarkdown";
import isUrl from "../core/queries/isUrl";
import selectionIsInCode from "../core/queries/isInCode";
import { hasMath } from "../math/math-from-html";
import { LANGUAGES } from "./Prism";

function isDropboxPaper(html: string): boolean {
  // The best we have to detect if a paste is likely coming from Paper
  // In this case it's actually better to use the text version
  return html?.includes("usually-unique-id");
}

// a fenced block of code, to the end if it is not closed, or a block of math
const VERBATIM =
  /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(?:(`{3,})[^\n`]*$(?:[^]*?\n[ \t>]*\1`*[ \t]*$|[^]*)|(~{3,})[^\n]*$(?:[^]*?\n[ \t>]*\2~*[ \t]*$|[^]*)|\$\$[ \t]*$[^]*?\$\$[ \t]*$)/gm;

/**
 * Add support for additional syntax that users paste even though it isn't
 * supported by the markdown parser directly by massaging the text content.
 *
 * @param text The incoming pasted plain text
 */
export function normalizePastedMarkdown(text: string): string {
  const CHECKBOX_REGEX = /^[^\S\n]?(\[(X|\s|_|-)\]\s(.*)?)/gim;

  const normalize = (part: string) =>
    part
      // find checkboxes not contained in a list and wrap them in list items
      .replace(CHECKBOX_REGEX, (match) => `- ${match.trim()}`)
      // more than one empty line: an empty paragraph, to keep the space. One is
      // only what separates two blocks
      .replace(/\n{3,}/g, "\n\n\\\n");

  // the lines of Windows
  text = text.replace(/\r\n?/g, "\n");
  let out = "";
  let end = 0;
  // code and math are kept as they are
  for (const block of text.matchAll(VERBATIM)) {
    out += normalize(text.slice(end, block.index)) + block[0];
    end = block.index + block[0].length;
  }
  return out + normalize(text.slice(end));
}

/**
 * What is pasted is open at its ends, to join the text around. Not into math
 * nor an image, which would leave only the text in it: they are kept whole.
 */
export function closeWholeNodes(slice: Slice): Slice {
  const depth = (
    open: number,
    first: Node | null,
    next: (node: Node) => Node | null
  ) => {
    let depth = 0;
    for (
      let node = first;
      node && depth < open && !node.isInline && !node.type.spec.atom;
      node = next(node)
    ) {
      depth++;
    }
    return depth;
  };
  const { content, openStart, openEnd } = slice;
  const start = depth(openStart, content.firstChild, (node) => node.firstChild);
  const end = depth(openEnd, content.lastChild, (node) => node.lastChild);
  return start === openStart && end === openEnd
    ? slice
    : new Slice(content, start, end);
}

/**
 * The document of a text pasted, open where it starts or ends with a
 * paragraph: it joins the text at the cursor. Other blocks are kept whole.
 */
export function sliceOfPasted(doc: Node, text: string): Slice {
  let { content } = doc;
  const isParagraph = (node: Node | null) => node?.type.name === "paragraph";

  // a part of a line: with the spaces around it, which Markdown drops
  const only = content.childCount === 1 ? content.firstChild : null;
  if (only && isParagraph(only) && !text.includes("\n")) {
    const spaces = (match: RegExpMatchArray | null) =>
      match ? Fragment.from(doc.type.schema.text(match[0])) : Fragment.empty;
    content = Fragment.from(
      only.copy(
        spaces(text.match(/^[ \t]+/))
          .append(only.content)
          .append(
            only.childCount ? spaces(text.match(/[ \t]+$/)) : Fragment.empty
          )
      )
    );
  }
  return new Slice(
    content,
    isParagraph(content.firstChild) ? 1 : 0,
    isParagraph(content.lastChild) ? 1 : 0
  );
}

export default class PasteHandler extends Extension {
  get name() {
    return "markdown-paste";
  }

  get plugins() {
    return [
      new Plugin({
        props: {
          transformPastedHTML(html: string) {
            if (isDropboxPaper(html)) {
              // Fixes double paragraphs when pasting from Dropbox Paper
              html = html.replace(/<div><br><\/div>/gi, "<p></p>");
            }
            return html;
          },
          transformPasted: closeWholeNodes,
          handlePaste: (view, event: ClipboardEvent) => {
            if (view.props.editable && !view.props.editable(view.state)) {
              return false;
            }
            if (!event.clipboardData) {
              return false;
            }

            const text = event.clipboardData.getData("text/plain");
            const html = event.clipboardData.getData("text/html");
            const vscode = event.clipboardData.getData("vscode-editor-data");
            const { state, dispatch } = view;

            // If the users selection is currently in a code block then paste
            // as plain text, ignore all formatting and HTML content.
            if (selectionIsInCode(view.state)) {
              // no text, e.g. an image: the code selected is not to be lost
              if (!text) return false;
              event.preventDefault();

              view.dispatch(view.state.tr.insertText(text));
              return true;
            }

            // then check if the clipboard contents can be parsed as a single
            // url, this is mainly for allowing pasted urls to become embeds
            if (isUrl(text)) {
              // just paste the link mark directly onto the selected text
              if (!state.selection.empty) {
                toggleMark(this.editor.schema.marks.link, { href: text })(
                  state,
                  dispatch
                );
                return true;
              }

              // Is this link embeddable? Create an embed!
              const { embeds } = this.editor.props;

              if (embeds && !isInTable(state)) {
                for (const embed of embeds) {
                  const matches = embed.matcher(text);
                  if (matches) {
                    this.editor.commands.embed({
                      href: text,
                    });
                    return true;
                  }
                }
              }

              // well, it's not an embed and there is no text selected – so just
              // go ahead and insert the link directly
              const transaction = view.state.tr
                .insertText(text, state.selection.from, state.selection.to)
                .addMark(
                  state.selection.from,
                  state.selection.to + text.length,
                  state.schema.marks.link.create({ href: text })
                );
              view.dispatch(transaction);
              return true;
            }

            // Because VSCode is an especially popular editor that places metadata
            // on the clipboard, we can parse it to find out what kind of content
            // was pasted.
            let vscodeMeta: { mode?: string } | undefined;
            if (vscode) {
              try {
                vscodeMeta = JSON.parse(vscode);
              } catch {
                vscodeMeta = undefined;
              }
            }
            const pasteCodeLanguage = vscodeMeta?.mode;

            if (pasteCodeLanguage && pasteCodeLanguage !== "markdown") {
              event.preventDefault();
              view.dispatch(
                view.state.tr
                  .replaceSelectionWith(
                    view.state.schema.nodes.code_fence.create({
                      language: Object.keys(LANGUAGES).includes(
                        pasteCodeLanguage
                      )
                        ? pasteCodeLanguage
                        : null,
                    })
                  )
                  .insertText(text)
              );
              return true;
            }

            // If the HTML on the clipboard is from Prosemirror then the best
            // compatability is to just use the HTML parser, regardless of
            // whether it "looks" like Markdown, see: outline/outline#2416
            if (html?.includes("data-pm-slice")) {
              return false;
            }

            // The text of math shown on a web page is only its symbols, often
            // one a line, which may look like Markdown: the HTML has it all
            if (pasteCodeLanguage !== "markdown" && hasMath(html)) {
              return false;
            }

            // If the text on the clipboard looks like Markdown OR there is no
            // html on the clipboard then try to parse content as Markdown
            if (
              (isMarkdown(text) && !isDropboxPaper(html)) ||
              html.length === 0 ||
              pasteCodeLanguage === "markdown"
            ) {
              event.preventDefault();

              const paste = this.editor.pasteParser.parse(
                normalizePastedMarkdown(text)
              );
              const slice = sliceOfPasted(paste, text);

              const transaction = view.state.tr.replaceSelection(slice);
              view.dispatch(transaction);
              return true;
            }

            // otherwise use the default HTML parser which will handle all paste
            // "from the web" events
            return false;
          },
        },
      }),
    ];
  }
}
