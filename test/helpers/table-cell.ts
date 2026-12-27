import type { TableCellEditor } from "../../src/editor/table-cursor";

/** One edit sent to a table cell's own editor. */
interface CellEdit {
    changes?: { from: number; to?: number; insert: string };
    selection?: { anchor: number };
}

/**
 * A stand-in for the small editor Obsidian opens inside a table cell. It
 * holds `text` with a selection from `anchor` to `head` (one number is a
 * plain cursor), and `dispatched` records every edit sent to it.
 */
export function fakeCell(text: string, anchor: number, head = anchor): { cell: TableCellEditor; dispatched: CellEdit[] } {
    const dispatched: CellEdit[] = [];
    const cell: TableCellEditor = {
        state: {
            doc: { toString: () => text },
            selection: { main: { head, anchor } },
        },
        dispatch: (spec) => {
            dispatched.push(spec);
        },
    };
    return { cell, dispatched };
}
