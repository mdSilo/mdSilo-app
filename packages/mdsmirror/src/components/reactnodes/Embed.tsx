import type { Token } from "markdown-it";
import { NodeSpec, NodeType, Node as ProsemirrorNode } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import * as React from "react";
import { TbFilePlus } from "react-icons/tb";
import Widget from "./Widget";
import { MarkdownSerializerState } from "../../core/mdSerializer";
import embedsRule from "../../core/rules/embedsRule";
import { ComponentProps, EmbedDescriptor } from "../types";
import { Dispatch } from "../../types";
import { isSafeHref } from "../../marks/Link";
import Node from "../../nodes/Node";
import { EmbedProps } from "../embeds/Frame";

export default class Embed extends Node {
  get name() {
    return "embed";
  }

  get schema(): NodeSpec {
    return {
      content: "inline*",
      group: "block",
      atom: true,
      attrs: {
        href: {},
      },
      parseDOM: [
        {
          tag: "iframe.embed",
          getAttrs: (dom: HTMLIFrameElement) => {
            const embeds: EmbedDescriptor[] = this.options.embeds ?? [];
            const href = dom.getAttribute("src") || "";
            // of another site: not one of ours
            return embeds.some((embed) => embed.matcher(href))
              ? { href }
              : false;
          },
        },
        {
          tag: "a.disabled-embed",
          getAttrs: (dom: HTMLAnchorElement) => {
            const href = dom.getAttribute("href") || "";
            return isSafeHref(href) ? { href } : false;
          },
        },
      ],
      toDOM: (node) => [
        "iframe",
        {
          class: "embed",
          src: isSafeHref(node.attrs.href) ? node.attrs.href : undefined,
          contentEditable: "false",
        },
        0,
      ],
    };
  }

  get rulePlugins() {
    return [embedsRule(this.options.embeds)];
  }

  component({ isEditable, isSelected, theme, node }: ComponentProps) {
    const { embeds = [], embedsDisabled } = this.editor.props;

    let embed: EmbedDescriptor | undefined;
    let matches: ReturnType<EmbedDescriptor["matcher"]> = false;
    for (embed of embeds) {
      matches = embed.matcher(node.attrs.href);
      if (matches) break;
    }

    if (!embed || !matches) {
      return null;
    }
    const Component = embed.component as React.ElementType;

    if (embedsDisabled) {
      return (
        <DisabledEmbed
          attrs={{
            href: node.attrs.href,
            matches: matches as RegExpMatchArray,
          }}
          embed={embed}
          isEditable={isEditable}
          isSelected={isSelected}
        />
      );
    }

    return (
      <Component
        attrs={{ ...node.attrs, matches }}
        isEditable={isEditable}
        isSelected={isSelected}
        theme={theme}
      />
    );
  }

  commands({ type }: { type: NodeType }) {
    return (attrs: Record<string, any>) =>
      (state: EditorState, dispatch: Dispatch) => {
        dispatch(
          state.tr.replaceSelectionWith(type.create(attrs)).scrollIntoView()
        );
        return true;
      };
  }

  toMarkdown(state: MarkdownSerializerState, node: ProsemirrorNode) {
    state.ensureNewLine();
    state.write(
      "[" +
        state.esc(node.attrs.href, false) +
        "](" +
        state.esc(node.attrs.href, false) +
        ")"
    );
    state.write("\n\n");
  }

  parseMarkdown() {
    return {
      node: "embed",
      getAttrs: (token: Token) => ({
        href: token.attrGet("href"),
      }),
    };
  }
}

export function DisabledEmbed(props: EmbedProps) {
  return (
    <Widget
      title={props.embed.title}
      href={props.attrs.href}
      context={props.attrs.href.replace(/^https?:\/\//, "")}
      isSelected={props.isSelected}
    >
      <TbFilePlus color="currentColor" size={20} />
    </Widget>
  );
}
