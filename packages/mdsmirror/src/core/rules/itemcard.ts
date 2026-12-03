import type { MarkdownIt, Token } from "markdown-it";
import isUrl from "../queries/isUrl";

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

// check if turn markdown [](url) to itemcard
function isItemcard(token: Token) {
  const href = token.attrGet("href")?.toString();
  const reg = /^https:\/\/mdsilo\.com\/item\/(.+)$/i;
  return Boolean(href && reg.test(href));
}

export default function linksToItemcards(md: MarkdownIt) {
  md.core.ruler.after("breaks", "itemcards", (state) => {
    const tokens = state.tokens;

    for (let i = 1; i < tokens.length - 1; i++) {
      // Only convert a standalone itemcard link that is the sole content of a paragraph
      if (
        isInline(tokens[i]) &&
        isParagraph(tokens[i - 1]) &&
        tokens[i + 1]?.type === "paragraph_close"
      ) {
        const tokenChildren = tokens[i].children || [];
        if (
          tokenChildren.length === 3 &&
          isLinkOpen(tokenChildren[0]) &&
          isLinkClose(tokenChildren[2]) &&
          isItemcard(tokenChildren[0])
        ) {
          const current = tokenChildren[1];
          const { content } = current;
          const parts = content.split("|");
          if (parts.length < 3) continue;
          const token = new state.Token("itemcard", "a", 0);
          token.attrSet("href", tokenChildren[0].attrGet("href") || "");
          const cover = parts.pop() || "";
          const info = parts.pop() || "";
          const title = parts.pop() || content;
          token.attrSet("cover", isUrl(cover) ? cover : "");
          token.attrSet("title", title);
          token.attrSet("info", info);

          tokens.splice(i - 1, 3, token);
          i--;
        }
      }
    }

    return false;
  });
}
