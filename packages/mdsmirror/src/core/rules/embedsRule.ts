import type { MarkdownIt, Token } from "markdown-it";
import { EmbedDescriptor } from "../../components/types";

function isParagraph(token: Token) {
  return token.type === "paragraph_open";
}

function isInline(token: Token) {
  return token.type === "inline" && token.level === 1;
}

function isLinkOpen(token: Token) {
  return token.type === "link_open";
}

function isLinkClose(token: Token) {
  return token.type === "link_close";
}

export default function linksToEmbeds(embeds: EmbedDescriptor[]) {
  function isEmbed(token: Token, link: Token) {
    const href = link.attrs ? link.attrs[0][1] : "";
    const simpleLink = href === token.content;

    if (!simpleLink) {
      return false;
    }
    if (!embeds) {
      return false;
    }

    for (const embed of embeds) {
      const matches = embed.matcher(href);
      if (matches) {
        return {
          ...embed,
          matches,
        };
      }
    }

    return false;
  }

  return function markdownEmbeds(md: MarkdownIt) {
    md.core.ruler.after("inline", "embeds", (state) => {
      const tokens = state.tokens;

      for (let i = 1; i < tokens.length - 1; i++) {
        // Only convert a standalone link that is the sole content of a top-level paragraph
        if (
          isInline(tokens[i]) &&
          isParagraph(tokens[i - 1]) &&
          tokens[i + 1]?.type === "paragraph_close"
        ) {
          const tokenChildren = tokens[i].children || [];
          if (
            tokenChildren.length === 3 &&
            isLinkOpen(tokenChildren[0]) &&
            isLinkClose(tokenChildren[2])
          ) {
            const current = tokenChildren[1];
            const result = isEmbed(current, tokenChildren[0]);
            if (result) {
              const token = new state.Token("embed", "iframe", 0);
              token.attrSet("href", current.content);
              tokens.splice(i - 1, 3, token);
              i--;
            }
          }
        }
      }

      return false;
    });
  };
}
