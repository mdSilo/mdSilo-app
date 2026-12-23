import { Node } from "prosemirror-model";
import { EditorState, Plugin, Transaction } from "prosemirror-state";
import { TableMap } from "prosemirror-tables";
import { changedDescendants } from "../core/helper";

/**
 * A ProseMirror plugin that fixes tables in an incorrect state: header cells
 * should only exist in the first row or column
 */
export class FixTablesPlugin extends Plugin {
  constructor() {
    super({
      appendTransaction: (_transactions, oldState, state) => {
        let tr: Transaction | undefined;
        const check = (node: Node, pos: number) => {
          if (node.type.spec.tableRole === "table") {
            tr = this.fixTable(state, node, pos, tr);
          }
        };
        if (!oldState) {
          state.doc.descendants(check);
        } else if (oldState.doc !== state.doc) {
          changedDescendants(oldState.doc, state.doc, 0, check);
        }
        return tr;
      },
    });
  }

  private fixTable(
    state: EditorState,
    table: Node,
    pos: number,
    tr: Transaction | undefined
  ): Transaction | undefined {
    const map = TableMap.get(table);

    // If the table has header cells that are not in the first row or column
    // then convert them to regular cells
    const cellPositions = map.cellsInRect({
      left: 1,
      top: 1,
      right: map.width,
      bottom: map.height,
    });

    for (let i = 0; i < cellPositions.length; i++) {
      const cellPos = cellPositions[i];
      const cell = table.nodeAt(cellPos);
      if (cell && cell.type === state.schema.nodes.th) {
        tr = (tr ?? state.tr).setNodeMarkup(
          cellPos + pos + 1,
          state.schema.nodes.td,
          cell.attrs
        );
      }
    }

    // with what was fixed in the tables before this one
    return tr;
  }
}
