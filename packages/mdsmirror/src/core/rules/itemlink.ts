import titleLinkRule from "./titleLink";

/**
 * Item links to the book of the title: `{{title}}` or `{{title|alias}}`.
 * Typing `{{` in the editor searches the items and inserts a link to the one
 * picked instead.
 */
export default titleLinkRule(
  "itemlink",
  "{{",
  /^\{\{([^{|}\n]+)(?:\|([^{|}\n]+))?\}\}/,
  (title) => `book:${title}`
);
