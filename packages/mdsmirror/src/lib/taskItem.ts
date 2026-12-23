/**
 * The box of an item of a web page which is a task: a checkbox before its text,
 * e.g. `<li><input type="checkbox" checked> done</li>` of GitHub.
 */
export function boxOfItem(item: Element): HTMLInputElement | undefined {
  const box = item.querySelector<HTMLInputElement>('input[type="checkbox"]');
  // of this item, not of one in it
  if (!box || box.closest("li") !== item) return undefined;
  for (let node: Node = box; node !== item; node = node.parentNode as Node) {
    for (let prev = node.previousSibling; prev; prev = prev.previousSibling) {
      if (prev.nodeType !== 8 && prev.textContent?.trim()) return undefined;
    }
  }
  return box;
}
