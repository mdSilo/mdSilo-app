import type { MarkdownIt, Token } from "markdown-it";

const CHECKBOX_REGEX = /^\[(X|\s|_|-)\]\s(.*)?/i;

function matches(token: Token | void) {
  const first = token?.children?.[0];
  if (!first || first.type !== "text") return null;
  return first.content.match(CHECKBOX_REGEX);
}

function isInline(token: Token | void): boolean {
  return !!token && token.type === "inline";
}

function isParagraph(token: Token | void): boolean {
  return !!token && token.type === "paragraph_open";
}

function isListItem(token: Token | void): boolean {
  return (
    !!token &&
    (token.type === "list_item_open" || token.type === "checkbox_item_open")
  );
}

function looksLikeChecklist(tokens: Token[], index: number) {
  return (
    isInline(tokens[index]) &&
    isListItem(tokens[index - 2]) &&
    isParagraph(tokens[index - 1]) &&
    matches(tokens[index])
  );
}

export default function markdownItCheckbox(md: MarkdownIt) {
  function render(tokens: Token[], idx: number) {
    const token = tokens[idx];
    const checked = !!token.attrGet("checked");

    if (token.nesting === 1) {
      // opening tag
      return `<li class="checkbox-list-item"><span class="checkbox ${
        checked ? "checked" : ""
      }">${checked ? "[x]" : "[ ]"}</span>`;
    } else {
      // closing tag
      return "</li>\n";
    }
  }

  md.renderer.rules.checkbox_item_open = render;
  md.renderer.rules.checkbox_item_close = render;

  // insert a new rule after the "inline" rules are parsed
  md.core.ruler.after("inline", "checkboxes", (state) => {
    const tokens = state.tokens;

    // work backwards through the tokens and find text that looks like a checkbox
    for (let i = tokens.length - 1; i > 0; i--) {
      const matches = looksLikeChecklist(tokens, i);
      if (matches) {
        const value = matches[1];
        const checked = value.toLowerCase() === "x";

        // Find the matching close token of this list item respecting nesting depth
        let depth = 0;
        let closeIdx = i - 2;
        for (let j = i - 2; j < tokens.length; j++) {
          if (
            tokens[j].type === "list_item_open" ||
            tokens[j].type === "checkbox_item_open"
          ) {
            depth++;
          } else if (
            tokens[j].type === "list_item_close" ||
            tokens[j].type === "checkbox_item_close"
          ) {
            depth--;
            if (depth === 0) {
              closeIdx = j;
              break;
            }
          }
        }

        // Convert the enclosing bullet_list_open / bullet_list_close pair together
        // only when finding their balanced pair at the list level.
        if (tokens[i - 3]?.type === "bullet_list_open") {
          tokens[i - 3].type = "checkbox_list_open";
          let listDepth = 0;
          for (let j = i - 3; j < tokens.length; j++) {
            if (
              tokens[j].type === "bullet_list_open" ||
              tokens[j].type === "checkbox_list_open"
            ) {
              listDepth++;
            } else if (
              tokens[j].type === "bullet_list_close" ||
              tokens[j].type === "checkbox_list_close"
            ) {
              listDepth--;
              if (listDepth === 0) {
                tokens[j].type = "checkbox_list_close";
                break;
              }
            }
          }
        }

        // remove [ ] [x] from list item label – must use the content from the
        // child for escaped characters to be unescaped correctly.
        const tokenChildren = tokens[i].children;
        if (tokenChildren && tokenChildren[0]?.type === "text") {
          const contentMatches = tokenChildren[0].content.match(CHECKBOX_REGEX);

          if (contentMatches) {
            // none when the label starts with code, a link...: "[ ] `code`"
            const label = contentMatches[2] ?? "";

            tokens[i].content = label;
            tokenChildren[0].content = label;
          }
        }

        // open list item and ensure checked state is transferred
        tokens[i - 2].type = "checkbox_item_open";

        if (checked === true) {
          tokens[i - 2].attrs = [["checked", "true"]];
        }

        // close the list item
        if (
          tokens[closeIdx]?.type === "list_item_close" ||
          tokens[closeIdx]?.type === "checkbox_item_close"
        ) {
          tokens[closeIdx].type = "checkbox_item_close";
        }
      }
    }

    return false;
  });
}
