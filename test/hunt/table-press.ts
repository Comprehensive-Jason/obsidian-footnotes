import type { Editor, EditorChange, EditorPosition } from "obsidian";

import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import type FootnotePlugin from "../../src/main";
import { resolveTableCellCursor, type TableCellEditor } from "../../src/editor/table-cursor";
import { fakeCell } from "./fake-cell";

/** Focus sits in the body row of a table with one header row. */
function activeCell(cellIndex: number) {
    const bodyRow = {};
    const table = { rows: [{}, bodyRow] as unknown[] };
    const td = { cellIndex };
    return {
        closest(selector: string) {
            if (selector === "td, th") return td;
            if (selector === "table") return table;
            if (selector === "tr") return bodyRow;
            return null;
        },
    };
}

export function resolve(lineText: string, cellText: string, head: number, cellIndex = 0): ReturnType<typeof resolveTableCellCursor> {
    const active = activeCell(cellIndex);
    const cellView: TableCellEditor = {
        state: { doc: { toString: () => cellText }, selection: { main: { head, anchor: head } } },
        dispatch() {},
    };
    class MainView {
        static findFromDOM() {
            return cellView;
        }
        contentDOM = { ownerDocument: { activeElement: active }, contains: () => true };
        posAtDOM = () => 100;
    }
    const editor = {
        cm: new MainView(),
        offsetToPos: () => ({ line: 5, ch: 0 }),
        lastLine: () => 20,
        getLine: () => lineText,
    } as unknown as Editor;
    return resolveTableCellCursor(editor);
}

export async function pressInCell(lines: string[], shown: string, head: number) {
    const active = activeCell(0);
    const { cell: cellView, dispatched: cellChanges } = fakeCell(shown, head);
    class MainView {
        static findFromDOM() {
            return cellView;
        }
        contentDOM = { ownerDocument: { activeElement: active }, contains: () => true };
        posAtDOM = () => 0;
        focus() {}
    }
    const appliedChanges: EditorChange[] = [];
    const doc = {
        cm: new MainView(),
        getCursor: () => ({ line: 0, ch: 0 }),
        getLine: (line: number) => lines[line],
        getValue: () => lines.join("\n"),
        lineCount: () => lines.length,
        lastLine: () => lines.length - 1,
        offsetToPos: () => ({ line: 0, ch: 0 }),
        setCursor() {},
        scrollIntoView() {},
        transaction(spec: { changes?: EditorChange[]; selection?: { from: EditorPosition } }) {
            if (spec.changes) appliedChanges.push(...spec.changes);
        },
    } as unknown as Editor;
    const plugin = {
        app: { workspace: { getActiveViewOfType: () => ({ editor: doc }) }, vault: {} },
        settings: {
            insertAtEndOfWord: false,
            enablePopupEditor: false,
            enableFootnotePrefix: false,
            enableFootnoteSectionHeading: false,
            footnoteSectionHeading: "",
            enableRemoveBlankLastLines: true,
            lintOnFootnoteCreation: false,
        },
    } as unknown as FootnotePlugin;

    await insertAutonumFootnote(plugin);
    return { cellChanges, appliedChanges };
}
