import titleLinkRule from "./titleLink";

/** Wiki links to notes: `[[target]]` or `[[target|alias]]` */
export default titleLinkRule(
  "wikilink",
  "[[",
  /^\[\[([^[|\]\n]+)(?:\|([^[|\]\n]+))?\]\]/,
  (title) => title
);
