import { describe, expect, it } from "vitest";

import { insertInTableCell } from "../src/commands/create-footnote";
import type FootnotePlugin from "../src/main";
import { fakeCell } from "./helpers/table-cell";
import { fakePlugin as sharedFakePlugin } from "./helpers/fake-plugin";

// Regression companion to the table-corruption smoke test (2026-07-15).
// The contract with Obsidian itself - that a cell sub-editor can be FOUND
// and that its dispatch syncs back to the document - can only be verified
// by the smoke layer against the real app. What CAN be pinned here is the
// deterministic half: given a found cell editor, the dispatched edit must
// target the right offset and land the caret in the right place.

function fakePlugin(insertAtEndOfWord: boolean): FootnotePlugin {
    return sharedFakePlugin({ insertAtEndOfWord });
}

describe("insertInTableCell", () => {
    it("inserts at the caret when end-of-word is off", () => {
        //                            0123456
        const { cell, dispatched } = fakeCell("Dolor ", 3);
        insertInTableCell(cell, fakePlugin(false), "[^]", 2);
        expect(dispatched).toEqual([
            { changes: { from: 3, to: 3, insert: "[^]" }, selection: { anchor: 5 } },
        ]);
    });

    it("moves a mid-word caret to the end of the word when end-of-word is on", () => {
        const { cell, dispatched } = fakeCell("Dolor sit", 2);
        insertInTableCell(cell, fakePlugin(true), "[^]", 2);
        expect(dispatched).toEqual([
            { changes: { from: 5, to: 5, insert: "[^]" }, selection: { anchor: 7 } },
        ]);
    });

    it("keeps a caret that touches no word where it is, even with end-of-word on", () => {
        // the user's repro: caret at the end of the cell, after a space
        const { cell, dispatched } = fakeCell("Dolor ", 6);
        insertInTableCell(cell, fakePlugin(true), "[^]", 2);
        expect(dispatched).toEqual([
            { changes: { from: 6, to: 6, insert: "[^]" }, selection: { anchor: 8 } },
        ]);
    });

    it("places the caret after a full numbered reference", () => {
        const { cell, dispatched } = fakeCell("Sit", 3);
        insertInTableCell(cell, fakePlugin(false), "[^12]", "[^12]".length);
        expect(dispatched[0]?.selection).toEqual({ anchor: 8 });
    });
});
