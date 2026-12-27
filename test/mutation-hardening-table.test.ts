import type { Editor } from "obsidian";
import { describe, expect, it } from "vitest";

import {
    activeTableCellEditor,
    nestedSubEditorOwnsFocus,
    resolveTableCellCursor,
    tableRowCellSpans,
    type TableCellEditor,
} from "../src/editor/table-cursor";

// The checks src/editor/table-cursor.ts makes before it trusts a table cell:
// each test breaks one of them and expects a quiet null, never a throw and
// never a made-up place.

/** A cell editor holding `text`, with its caret at `head`. */
const cellView = (text = "", head = 0): TableCellEditor => ({
    state: { doc: { toString: () => text }, selection: { main: { head, anchor: head } } },
    dispatch() {},
});

describe("nestedSubEditorOwnsFocus", () => {
    it("returns false (not undefined) when there is no cm", () => {
        const editor = { cm: undefined } as unknown as Editor;
        expect(nestedSubEditorOwnsFocus(editor)).toBe(false);
    });

    it("returns true when a nested, contained element other than contentDOM owns focus", () => {
        const nestedEl = {};
        const contentDOM = {
            ownerDocument: { activeElement: nestedEl },
            contains: (el: unknown) => el === nestedEl,
        };
        const editor = { cm: { contentDOM } } as unknown as Editor;
        expect(nestedSubEditorOwnsFocus(editor)).toBe(true);
    });

    it("returns false when the focused element IS contentDOM itself", () => {
        const contentDOM: { ownerDocument: { activeElement: unknown }; contains: (el: unknown) => boolean } = {
            ownerDocument: { activeElement: null },
            contains: () => true,
        };
        contentDOM.ownerDocument.activeElement = contentDOM;
        const editor = { cm: { contentDOM } } as unknown as Editor;
        expect(nestedSubEditorOwnsFocus(editor)).toBe(false);
    });
});

describe("activeTableCellEditor", () => {
    it("returns null (not a throw) when nothing is focused", () => {
        const contentDOM = {
            ownerDocument: { activeElement: null },
            contains: () => true,
        };
        const cm = { contentDOM, constructor: class {} };
        const editor = { cm } as unknown as Editor;
        expect(activeTableCellEditor(editor)).toBeNull();
    });

    it("returns null when the focused element is contentDOM itself, even if it self-contains", () => {
        const fakeView = cellView();
        const contentDOM: {
            ownerDocument: { activeElement: unknown };
            contains: () => boolean;
            closest: (sel: string) => unknown;
        } = {
            ownerDocument: { activeElement: null },
            contains: () => true,
            closest: (sel: string) => (sel === "td, th" ? {} : null),
        };
        contentDOM.ownerDocument.activeElement = contentDOM;
        class ViewClass {
            static findFromDOM() {
                return fakeView;
            }
        }
        const cm = { contentDOM, constructor: ViewClass };
        const editor = { cm } as unknown as Editor;
        expect(activeTableCellEditor(editor)).toBeNull();
    });

    it("returns null when the focused element is not actually contained", () => {
        const active = { closest: (sel: string) => (sel === "td, th" ? {} : null) };
        const contentDOM = {
            ownerDocument: { activeElement: active },
            contains: () => false,
        };
        const fakeView = cellView();
        class ViewClass {
            static findFromDOM() {
                return fakeView;
            }
        }
        const cm = { contentDOM, constructor: ViewClass };
        const editor = { cm } as unknown as Editor;
        expect(activeTableCellEditor(editor)).toBeNull();
    });

    it("returns null when the focused element has no td/th ancestor", () => {
        const active = { closest: () => null };
        const contentDOM = {
            ownerDocument: { activeElement: active },
            contains: () => true,
        };
        const fakeView = cellView();
        class ViewClass {
            static findFromDOM() {
                return fakeView;
            }
        }
        const cm = { contentDOM, constructor: ViewClass };
        const editor = { cm } as unknown as Editor;
        expect(activeTableCellEditor(editor)).toBeNull();
    });

    it("returns null (not a throw) when findFromDOM is unavailable", () => {
        const active = { closest: (sel: string) => (sel === "td, th" ? {} : null) };
        const contentDOM = {
            ownerDocument: { activeElement: active },
            contains: () => true,
        };
        class ViewClass {}
        const cm = { contentDOM, constructor: ViewClass };
        const editor = { cm } as unknown as Editor;
        expect(() => activeTableCellEditor(editor)).not.toThrow();
        expect(activeTableCellEditor(editor)).toBeNull();
    });

    it("returns null when findFromDOM resolves back to the main editor view", () => {
        const active = { closest: (sel: string) => (sel === "td, th" ? {} : null) };
        const contentDOM = {
            ownerDocument: { activeElement: active },
            contains: () => true,
        };
        class ViewClass {
            static findFromDOM() {
                return cm;
            }
        }
        const cm = { contentDOM, constructor: ViewClass };
        const editor = { cm } as unknown as Editor;
        expect(activeTableCellEditor(editor)).toBeNull();
    });

    // Baseline happy path: a genuinely distinct cell view is returned as-is.
    it("returns the distinct cell view on a full, valid match", () => {
        const active = { closest: (sel: string) => (sel === "td, th" ? {} : null) };
        const contentDOM = {
            ownerDocument: { activeElement: active },
            contains: () => true,
        };
        const fakeView = cellView();
        class ViewClass {
            static findFromDOM() {
                return fakeView;
            }
        }
        const cm = { contentDOM, constructor: ViewClass };
        const editor = { cm } as unknown as Editor;
        expect(activeTableCellEditor(editor)).toBe(fakeView);
    });
});

describe("tableRowCellSpans (mutation hardening)", () => {
    it("counts a leading-pipe-only row as one cell, not zero", () => {
        expect(tableRowCellSpans("| abc")).toEqual([{ from: 1, to: 5 }]);
    });
});

describe("resolveTableCellCursor (mutation hardening)", () => {
    /**
     * An editor whose focus is in a cell of a two-row table: the header on
     * line 5, the "| --- |" row on line 6, and one body row on line 7. Every
     * test changes one thing about it.
     */
    function editorInCell(opts: {
        cellIndex?: number;
        row?: "header" | "body" | "stranger";
        inTable?: boolean;
        /** what the cell shows and where its caret is; null when no cell editor is found */
        cell?: TableCellEditor | null;
        lastLine?: number;
        getLine?: (line: number) => string;
    }): Editor {
        const { cellIndex = 0, row = "body", inTable = true, cell = cellView(), lastLine = 20, getLine = () => "| a | b |" } = opts;
        const rows = { header: {}, body: {}, stranger: {} };
        const ancestors: Record<string, unknown> = {
            "td, th": { cellIndex },
            table: inTable ? { rows: [rows.header, rows.body] } : null,
            tr: rows[row],
        };
        class ViewClass {
            static findFromDOM() {
                return cell;
            }
        }
        const contentDOM = {
            ownerDocument: { activeElement: { closest: (sel: string) => ancestors[sel] ?? null } },
            contains: () => true,
        };
        return {
            cm: { contentDOM, constructor: ViewClass, posAtDOM: () => 100 },
            offsetToPos: () => ({ line: 5, ch: 0 }),
            lastLine: () => lastLine,
            getLine,
        } as unknown as Editor;
    }

    it("returns null (not a throw) when nothing is focused", () => {
        const contentDOM = { ownerDocument: { activeElement: null }, contains: () => true };
        const editor = { cm: { contentDOM, constructor: class {} } } as unknown as Editor;
        expect(resolveTableCellCursor(editor)).toBeNull();
    });

    it("returns null (not a throw) when there is no table ancestor", () => {
        expect(resolveTableCellCursor(editorInCell({ inTable: false }))).toBeNull();
    });

    it("returns null (not a throw) when no cell sub-editor view is found", () => {
        expect(resolveTableCellCursor(editorInCell({ cell: null }))).toBeNull();
    });

    it("returns null when the row isn't found among the table's rows", () => {
        expect(resolveTableCellCursor(editorInCell({ row: "stranger" }))).toBeNull();
    });

    it("resolves a header-row (rowIdx 0) cell to the header's own line", () => {
        const editor = editorInCell({ row: "header", getLine: (line) => (line === 5 ? "| a | b |" : "no pipes here") });
        expect(resolveTableCellCursor(editor)).toEqual({ line: 5, ch: 2 });
    });

    it("returns null when the resolved line is past the document's end", () => {
        expect(resolveTableCellCursor(editorInCell({ lastLine: 0 }))).toBeNull();
    });

    // "| a | b |" has two cells, 0 and 1
    it.each([-1, 2])("returns null (not a throw) when cellIndex is out of range: %i", (cellIndex) => {
        expect(resolveTableCellCursor(editorInCell({ cellIndex }))).toBeNull();
    });

    it("anchors an empty cell editor on the cell's leading whitespace, not its trailing", () => {
        const editor = editorInCell({ getLine: () => "|  ab | c |" });
        expect(resolveTableCellCursor(editor)).toEqual({ line: 7, ch: 3 });
    });

    // Since 2026-09-16 (B27) the resolver no longer searches for the cell
    // editor's text inside the raw cell: the cell's text begins at its
    // first non-space column, full stop. The search skipped the backslash
    // of a leading escaped pipe. The first non-space column wins even when
    // the shown text could be found somewhere else in the raw cell.
    it("starts at the cell's first non-space column even when the shown text also appears later", () => {
        const editor = editorInCell({ getLine: () => "|  xxab  | c |", cell: cellView("ab", 0) });
        expect(resolveTableCellCursor(editor)).toEqual({ line: 7, ch: 3 });
    });

    // only a backslash in front of a pipe is hidden in the cell
    it("counts a backslash that escapes no pipe as a character of its own", () => {
        const editor = editorInCell({ getLine: () => "|\\z| c |", cell: cellView("q", 1) });
        expect(resolveTableCellCursor(editor)).toEqual({ line: 7, ch: 2 });
    });
});
