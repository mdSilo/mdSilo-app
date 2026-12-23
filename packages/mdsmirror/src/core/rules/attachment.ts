import type { Token } from "markdown-it";
import soleLinksRule from "./soleLinks";

const ATTACHMENT_REGEX =
  /\.(pdf|docx?|xlsx?|pptx?|xps|odt|ods|odp|pages|numbers|key|zip)$/i;

// check if turn markdown [](url) to Attachment
function isAttachment(href: string) {
  return (
    href.startsWith("./") &&
    !href.includes("..") &&
    !href.includes("\\") &&
    ATTACHMENT_REGEX.test(href)
  );
}

function isNumeric(value?: string): value is string {
  return !!value && !isNaN(Number(value) - parseFloat(value));
}

export default soleLinksRule(
  "breaks",
  "attachments",
  (link: Token, { content }: Token, state) => {
    const href = link.attrGet("href")?.toString() ?? "";
    if (!isAttachment(href)) return undefined;

    // `title size`
    const parts = content.split(" ");
    const size = parts.length > 1 ? parts.pop() : "0";
    const token = new state.Token("attachment", "a", 0);
    token.attrSet("href", href);
    token.attrSet("size", isNumeric(size) ? size : "0");
    token.attrSet("title", isNumeric(size) ? parts.join(" ") : content);
    return token;
  }
);
