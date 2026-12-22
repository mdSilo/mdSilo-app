import type { MarkdownIt, StateInline } from "markdown-it";

// backslash escapes, e.g. `[[a\*b]]` written by the serializer
const ESCAPED_CHAR_REGEX = /\\([!-/:-@[-`{-~])/g;

const unescape = (str: string) => str.replace(ESCAPED_CHAR_REGEX, "$1");

/**
 * A rule recognizing links by title, `[[title]]` or `[[title|alias]]`.
 *
 * It is an inline rule running before `link` and `emphasis`, so the raw
 * title is matched as a whole: titles such as `_draft_` or `__init__` are
 * not split by emphasis before the link can be recognized.
 */
export default function titleLinkRule(
  name: string,
  /** what the link starts with */
  open: string,
  /** the link at the start of a text: its title, its alias */
  regex: RegExp,
  hrefOf: (title: string) => string
) {
  return (md: MarkdownIt) => {
    function tokenize(state: StateInline, silent: boolean) {
      if (!state.src.startsWith(open, state.pos)) {
        return false;
      }

      const match = regex.exec(state.src.slice(state.pos));
      if (!match) {
        return false;
      }

      const target = unescape(match[1]).trim();
      const text = unescape(match[2] || match[1]).trim();
      if (!target || !text) {
        return false;
      }

      const href = md.normalizeLink(hrefOf(target));
      if (!md.validateLink(href)) {
        return false;
      }

      if (!silent) {
        const linkOpen = state.push("link_open", "a", 1);
        linkOpen.attrs = [["href", href]];
        linkOpen.markup = name;
        linkOpen.info = "auto";

        const token = state.push("text", "", 0);
        token.content = text;

        const linkClose = state.push("link_close", "a", -1);
        linkClose.markup = name;
        linkClose.info = "auto";
      }

      state.pos += match[0].length;
      return true;
    }

    md.inline.ruler.before("link", name, tokenize);
  };
}
