import { act } from "@testing-library/react";
import { TableMap } from "prosemirror-tables";
import { EditorView } from "prosemirror-view";
import { renderEditor, select } from "./testUtils";

const rowsOf = (view: EditorView) => {
  const rows: string[][] = [];
  view.state.doc.child(0).forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => void cells.push(cell.textContent));
    rows.push(cells);
  });
  return rows;
};

// the cursor at the start of the cell
const putCursor = (view: EditorView, row: number, col: number) => {
  const table = view.state.doc.child(0);
  select(view, 1 + TableMap.get(table).positionAt(row, col, table) + 2);
};

const setup = (rows: string[]) =>
  renderEditor({ value: ["| a | b |", "|---|---|", ...rows].join("\n") });

describe("sorting a table", () => {
  const sorted = async (column: string[], direction: "asc" | "desc") => {
    const { ed, view } = setup(column.map((text) => `| ${text} | x |`));
    await act(async () => {
      putCursor(view, 1, 0);
      ed.commands.sortTable({ index: 0, direction });
    });
    const [header, ...rows] = rowsOf(view);
    expect(header).toEqual(["a", "b"]);
    return rows.map(([first]) => first);
  };

  test("by number, the text of the header aside", async () => {
    const column = ["10", "9", "1,000", "-2"];
    expect(await sorted(column, "asc")).toEqual(["-2", "9", "10", "1,000"]);
    expect(await sorted(column, "desc")).toEqual(["1,000", "10", "9", "-2"]);
  });

  test("prices and percents", async () => {
    expect(await sorted(["$20", "$3"], "asc")).toEqual(["$3", "$20"]);
    expect(await sorted(["20%", "3%"], "asc")).toEqual(["3%", "20%"]);
  });

  test("a sign alone is a text, not 0", async () => {
    expect(await sorted(["$", "-5", "3"], "asc")).toEqual(["-5", "$", "3"]);
  });

  test("text, with the numbers in it", async () => {
    // not the number 2024 for each
    expect(
      await sorted(["2024-10-01", "2024-02-01", "2024-09-01"], "asc")
    ).toEqual(["2024-02-01", "2024-09-01", "2024-10-01"]);
    expect(await sorted(["v10", "v9"], "asc")).toEqual(["v9", "v10"]);
  });

  test("the empty cells are at the end both ways", async () => {
    expect(await sorted(["", "2", "1"], "asc")).toEqual(["1", "2", ""]);
    expect(await sorted(["", "1", "2"], "desc")).toEqual(["2", "1", ""]);
  });
});

describe("inserting a row", () => {
  test("before the one of the cursor, not by its column", async () => {
    const { ed, view } = setup(["| 1 | 2 |", "| 3 | 4 |"]);
    await act(async () => {
      putCursor(view, 2, 0);
      ed.commands.addRowBefore({});
    });
    expect(rowsOf(view).map(([first]) => first)).toEqual(["a", "1", "", "3"]);
  });

  test("before the header, the first row is still a header", async () => {
    const { ed, view } = setup(["| 1 | 2 |"]);
    await act(async () => {
      putCursor(view, 0, 0);
      ed.commands.addRowBefore({ index: 0 });
    });
    const table = view.state.doc.child(0);
    expect(table.childCount).toBe(3);
    const types = (i: number) => table.child(i).child(0).type.name;
    expect([types(0), types(1), types(2)]).toEqual(["th", "td", "td"]);
  });
});
