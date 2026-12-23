export default function isMarkdown(text: string): boolean {
  // code-ish
  const fences = text.match(/^```/gm);
  if (fences && fences.length > 1) {
    return true;
  }

  // link-ish
  // the end of a link, with the start of one anywhere before: looking for both
  // at once takes the square of the time in a text full of `[`, as JSON
  const open = text.indexOf("[");
  if (open >= 0 && /\]\((?:https?:\/)?\/\S+\)/.test(text.slice(open + 2))) {
    return true;
  }

  // heading-ish
  if (text.match(/^#{1,6}\s+\S+/gm)) {
    return true;
  }

  // list-ish
  const listItems = text.match(/^[\d-*].?\s\S+/gm);
  if (listItems && listItems.length > 1) {
    return true;
  }

  return false;
}
