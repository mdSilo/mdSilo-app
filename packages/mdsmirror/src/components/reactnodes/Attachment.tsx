import type { Token } from "markdown-it";
import { TbLink, TbPaperclip } from "react-icons/tb";
import { NodeSpec, NodeType, Node as ProsemirrorNode } from "prosemirror-model";
import * as React from "react";
import toggleWrap from "../../core/commands/toggleWrap";
import Widget from "./Widget";
import { MarkdownSerializerState } from "../../core/mdSerializer";
import attachmentRule from "../../core/rules/attachment";
import { ComponentProps } from "../types";
import Node from "../../nodes/Node";
import { escapeHref, isSafeHref } from "../../marks/Link";

export default class Attachment extends Node {
  get name() {
    return "attachment";
  }

  get rulePlugins() {
    return [attachmentRule];
  }

  get schema(): NodeSpec {
    return {
      attrs: {
        id: {
          default: null,
        },
        href: {
          default: null,
        },
        title: {},
        // in bytes, null if not known
        size: {
          default: null,
        },
      },
      group: "block",
      defining: true,
      atom: true,
      parseDOM: [
        {
          priority: 100,
          tag: "a.attachment",
          getAttrs: (dom: HTMLAnchorElement) => {
            return {
              id: dom.id,
              title: dom.innerText,
              href: dom.getAttribute("href"),
              size: sizeOf(dom.dataset.size),
            };
          },
        },
      ],
      toDOM: (node) => {
        const rawHref =
          typeof node.attrs.href === "string" ? node.attrs.href : "";
        const safeHref = isSafeHref(rawHref) ? rawHref : "#";
        return [
          "a",
          {
            class: `attachment`,
            id: node.attrs.id,
            href: safeHref,
            download: node.attrs.title,
            "data-size": node.attrs.size,
          },
          node.attrs.title,
        ];
      },
      toPlainText: (node: ProsemirrorNode) => node.attrs.title,
    };
  }

  component({ isSelected, node }: ComponentProps) {
    return (
      <Widget
        icon={<TbPaperclip />}
        href={node.attrs.href}
        title={node.attrs.title}
        context={node.attrs.href ? bytesToHumanReadable(node.attrs.size) : null}
        isSelected={isSelected}
        className="attachment-link"
        onClickAnchor={(href) => this.editor.props.onClickAttachment?.(href)}
      >
        {node.attrs.href && <TbLink color="currentColor" size={20} />}
      </Widget>
    );
  }

  commands({ type }: { type: NodeType }) {
    return (attrs: Record<string, any>) => toggleWrap(type, attrs);
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    const { title, size, href } = node.attrs;
    const text = sizeOf(size) === null ? title : `${title} ${size}`;
    state.ensureNewLine();
    state.write(`[${text}](${escapeHref(href ?? "")})\n\n`);
    state.ensureNewLine();
  }

  parseMarkdown() {
    return {
      node: "attachment",
      getAttrs: (tok: Token) => ({
        href: tok.attrGet("href"),
        title: tok.attrGet("title"),
        size: sizeOf(tok.attrGet("size")),
      }),
    };
  }
}

/** The bytes in the text of an attribute; null if not told, or not a number */
const sizeOf = (size: unknown): number | null => {
  const bytes = size === null || size === "" ? NaN : Number(size);
  return Number.isFinite(bytes) ? bytes : null;
};

/**
 * Converts bytes to human readable string for display
 *
 * @param bytes filesize in bytes
 * @returns Human readable filesize as a string
 */
export function bytesToHumanReadable(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "";
  }
  const whole = Math.floor(bytes);
  const out = ("0".repeat((whole.toString().length * 2) % 3) + whole).match(
    /.{3}/g
  );

  if (!out || whole < 1000) {
    return `${whole} Bytes`;
  }

  const f = out[1].substring(0, 2);

  return `${Number(out[0])}${f === "00" ? "" : `.${f}`} ${
    "  kMGTPEZY"[out.length]
  }B`;
}
