import type { MarkdownIt, StateCore, Token } from "markdown-it";

/**
 * A rule replacing the top-level paragraphs with nothing but a link in them
 * by the token `replace` makes of the link and its text, if it makes one.
 */
export default function soleLinksRule(
  after: string,
  name: string,
  replace: (link: Token, text: Token, state: StateCore) => Token | undefined
) {
  return (md: MarkdownIt) => {
    md.core.ruler.after(after, name, (state) => {
      const { tokens } = state;

      for (let i = 1; i < tokens.length - 1; i++) {
        if (
          tokens[i].type !== "inline" ||
          tokens[i].level !== 1 ||
          tokens[i - 1].type !== "paragraph_open" ||
          tokens[i + 1].type !== "paragraph_close"
        ) {
          continue;
        }
        const children = tokens[i].children || [];
        if (
          children.length !== 3 ||
          children[0].type !== "link_open" ||
          // an image, or code
          children[1].type !== "text" ||
          children[2].type !== "link_close"
        ) {
          continue;
        }
        const token = replace(children[0], children[1], state);
        if (token) {
          tokens.splice(i - 1, 3, token);
          i--;
        }
      }

      return false;
    });
  };
}
