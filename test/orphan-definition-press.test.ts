import { EditorPosition } from "obsidian";
import { describe, expect, it } from "vitest";

import { fakeEditor as sharedFakeEditor, FakeEditor } from "./helpers/fake-editor";
import { fakePlugin as sharedFakePlugin } from "./helpers/fake-plugin";

import FootnotePlugin from "../src/main";
import { shouldJumpFromDefinitionToReference } from "../src/commands/navigation";

// QOL sweep (2026-08-07): pressing a footnote hotkey with the caret on an
// ORPHANED definition ("[^x]: …" with no reference anywhere) used to fall
// through the whole cascade and insert a brand-new footnote right into the
// definitions area - the user almost certainly pressed the key to jump to
// the (deleted) reference. The press is now handled with an explanatory
// notice: cascade step 1 claims it and changes nothing.

function fakeEditor(lines: string[], cursor: EditorPosition): FakeEditor {
    return sharedFakeEditor(lines, { cursor, edits: true });
}

function fakePlugin(): FootnotePlugin {
    return sharedFakePlugin({
        insertAtEndOfWord: false,
        enablePopupEditor: false,
        enableFootnotePrefix: false,
    });
}

describe("footnote hotkey on an orphaned definition", () => {
    it("still jumps to the reference when one exists", () => {
        const lines = ["ref[^1] text", "", "[^1]: definition"];
        const cursor = { line: 2, ch: lines[2].length };
        const doc = fakeEditor(lines, cursor);
        expect(
            shouldJumpFromDefinitionToReference(lines[2], cursor, fakePlugin(), doc),
        ).toBe(true);
        expect(doc.cursor).toEqual({ line: 0, ch: "ref[^1]".length });
    });

    it("a definition-shaped line inside a code fence still falls through (#41)", () => {
        const lines = ["```", "[^orphan]: in code", "```"];
        const cursor = { line: 1, ch: 5 };
        const doc = fakeEditor(lines, cursor);
        expect(
            shouldJumpFromDefinitionToReference(lines[1], cursor, fakePlugin(), doc),
        ).toBe(false);
    });
});
