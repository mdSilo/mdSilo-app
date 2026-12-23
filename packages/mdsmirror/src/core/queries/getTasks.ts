import { Node } from "prosemirror-model";

export type Task = {
  text: string;
  completed: boolean;
};

/**
 * Iterates through the document to find all of the checklist items
 *
 * @param doc Prosemirror document node
 * @returns Array<Task>
 */
export function getTasks(doc: Node): Task[] {
  const tasks: Task[] = [];

  doc.descendants((node) => {
    if (!node.isBlock) {
      return false;
    }

    // in any list: a list may have plain items and tasks
    if (node.type.name === "checkbox_item") {
      let text = "";

      node.forEach((contentNode) => {
        if (contentNode.type.name === "paragraph") {
          text += contentNode.textContent;
        }
      });

      tasks.push({ text, completed: node.attrs.checked });
    }

    return true;
  });

  return tasks;
}
