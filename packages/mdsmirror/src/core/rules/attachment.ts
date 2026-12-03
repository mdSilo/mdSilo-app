import type { MarkdownIt, Token } from "markdown-it";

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

// check if turn markdown [](url) to Attachment
function isAttachment(token: Token) {
  const href = token.attrGet("href")?.toString();
  const reg =
    /\.(pdf|docx?|xlsx?|pptx?|xps|odt|ods|odp|pages|numbers|key|zip)$/i;
  return Boolean(
    href &&
    href.startsWith("./") &&
    !href.includes("..") &&
    !href.includes("\\") &&
    reg.test(href)
  );
}

export default function linksToAttachments(md: MarkdownIt) {
  md.core.ruler.after("breaks", "attachments", (state) => {
    const tokens = state.tokens;

    for (let i = 1; i < tokens.length - 1; i++) {
      // Only convert a standalone attachment link that is the sole content of a paragraph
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
          isAttachment(tokenChildren[0])
        ) {
          const current = tokenChildren[1];
          const { content } = current;
          const token = new state.Token("attachment", "a", 0);
          token.attrSet("href", tokenChildren[0].attrGet("href") || "");

          const parts = content.split(" ");
          const size = parts.length > 1 ? parts.pop() : "0";
          const title = isNumeric(size) ? parts.join(" ") : content;
          token.attrSet("size", isNumeric(size) ? size || "0" : "0");
          token.attrSet("title", title);

          tokens.splice(i - 1, 3, token);
          i--;
        }
      }
    }

    return false;
  });
}

export function isNumeric(value: any): boolean {
  return value && !isNaN(Number(value) - parseFloat(value));
}
