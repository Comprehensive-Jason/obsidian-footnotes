import type { TableCellEditor } from "../../src/editor/table-cursor";

/** A cell with a selection or one caret. Record edits without applying them. */
export function fakeCell(text: string, anchor: number, head = anchor) {
    const dispatched: Parameters<TableCellEditor["dispatch"]>[0][] = [];
    const cell: TableCellEditor = {
        state: { doc: { toString: () => text }, selection: { main: { anchor, head } } },
        dispatch(spec) {
            dispatched.push(spec);
        },
    };
    return { cell, dispatched };
}
