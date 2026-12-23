import type { Token } from "markdown-it";
import isUrl from "../queries/isUrl";
import soleLinksRule from "./soleLinks";

const ITEMCARD_REGEX = /^https:\/\/mdsilo\.com\/item\/(.+)$/i;

// turn markdown [title|info|cover](url) to itemcard
export default soleLinksRule(
  "breaks",
  "itemcards",
  (link: Token, { content }: Token, state) => {
    const href = link.attrGet("href")?.toString() ?? "";
    const parts = content.split("|");
    if (!ITEMCARD_REGEX.test(href) || parts.length < 3) return undefined;

    const cover = parts.pop() || "";
    const info = parts.pop() || "";
    const title = parts.pop() || content;
    const token = new state.Token("itemcard", "a", 0);
    token.attrSet("href", href);
    token.attrSet("cover", isUrl(cover) ? cover : "");
    token.attrSet("title", title);
    token.attrSet("info", info);
    return token;
  }
);
