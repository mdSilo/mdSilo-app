import { EditorState } from "prosemirror-state";
import { parser } from "../server";
import { FixTablesPlugin } from "./FixTables";

const TABLE = "| a | b |\n|---|---|\n| 1 | 2 |";

test("a table is fixed when the next one changed has nothing to fix", () => {
  const doc = parser.parse(`${TABLE}\n\ntext\n\n${TABLE}`);
  const state = EditorState.create({ doc, plugins: [new FixTablesPlugin()] });
  const cells: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "td" && node.textContent === "2") cells.push(pos);
  });
  expect(cells).toHaveLength(2);

  // in one edit: a header cell in the body of the first, a text in the second
  const tr = state.tr
    .setNodeMarkup(cells[0], state.schema.nodes.th)
    .insertText("x", cells[1] + 2);
  const next = state.apply(tr).doc;
  expect(next.nodeAt(cells[0])?.type.name).toBe("td");
  expect(next.nodeAt(cells[1])?.textContent).toBe("x2");
});
