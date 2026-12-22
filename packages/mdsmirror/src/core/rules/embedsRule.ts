import type { Token } from "markdown-it";
import { EmbedDescriptor } from "../../components/types";
import soleLinksRule from "./soleLinks";

/** Turn the links shown as their url, of a site of `embeds`, to embeds */
export default function linksToEmbeds(embeds: EmbedDescriptor[] | undefined) {
  return soleLinksRule(
    "inline",
    "embeds",
    (link: Token, { content }: Token, state) => {
      const href = link.attrs ? link.attrs[0][1] : "";
      if (
        href !== content ||
        !embeds?.some((embed) => embed.matcher(String(href)))
      ) {
        return undefined;
      }
      const token = new state.Token("embed", "iframe", 0);
      token.attrSet("href", content);
      return token;
    }
  );
}
