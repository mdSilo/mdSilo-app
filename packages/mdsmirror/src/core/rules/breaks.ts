import type { MarkdownIt, Token } from "markdown-it";

function isHardbreak(token: Token) {
  return (
    token.type === "hardbreak" ||
    (token.type === "text" && token.content === "\\")
  );
}

export default function markdownBreakToParagraphs(md: MarkdownIt) {
  // insert a new rule after the "inline" rules are parsed
  md.core.ruler.after("inline", "breaks", (state) => {
    const { Token } = state;
    const tokens = state.tokens;

    // work backwards through the tokens and split paragraphs on hardbreak tokens
    for (let i = tokens.length - 2; i > 0; i--) {
      if (
        tokens[i].type !== "inline" ||
        tokens[i - 1]?.type !== "paragraph_open" ||
        tokens[i + 1]?.type !== "paragraph_close"
      ) {
        // elsewhere, as in a heading over several lines: a line break
        tokens[i].children?.forEach((child) => {
          if (child.type === "hardbreak") child.type = "br";
        });
        continue;
      }
      const tokenChildren = tokens[i].children || [];
      if (!tokenChildren.some(isHardbreak)) continue;

      // Split children in order at each hardbreak so mid-paragraph hardbreaks
      // never concatenate or drop surrounding text, while standalone `\` lines
      // still produce empty paragraphs.
      const groups: Token[][] = [[]];
      for (const child of tokenChildren) {
        if (isHardbreak(child)) {
          groups.push([]);
        } else {
          groups[groups.length - 1].push(child);
        }
      }
      // A single standalone `\` line produces [ [], [] ] -> keep one empty paragraph
      if (
        groups.length > 1 &&
        groups[groups.length - 1].length === 0 &&
        tokenChildren[tokenChildren.length - 1] &&
        isHardbreak(tokenChildren[tokenChildren.length - 1])
      ) {
        groups.pop();
      }

      const nodes: Token[] = [];
      for (const group of groups) {
        nodes.push(new Token("paragraph_open", "p", 1));
        const inline = new Token("inline", "", 0);
        inline.level = tokens[i].level;
        const text = new Token("text", "", 0);
        text.content = "";
        inline.children = group.length ? group : [text];
        inline.content = "";
        nodes.push(inline);
        nodes.push(new Token("paragraph_close", "p", -1));
      }

      tokens.splice(i - 1, 3, ...nodes);
    }

    return false;
  });
}
