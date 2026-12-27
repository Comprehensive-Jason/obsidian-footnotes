import { describe, expect, it } from "vitest";

import { withoutDoubledDefinition } from "../../src/commands/popup-embed-writes";
import { usePopupWindow } from "./popup";
import { popupRound } from "./popup-save";

// BUG (the user's text is doubled): closing the popup soon after typing in
// it, with an edit to the note in that same moment, left the definition in
// the note twice: "[^1]: the definitionthe definition".
//
// Obsidian 1.16 saves the popup as it loses the focus. The note's own tab
// then reads the changed file, and with unsaved typing in the tab Obsidian
// merges the two. Both have the popup's text and the note as the tab last
// read it does not, so the text goes in twice.
//
// Seen in real Obsidian 1.16.2 on 2026-12-27, every time, by the smoke test
// "typing right after the popup closes is never wiped by the popup's own
// save (B31, 2026-09-16)", which runs the real merge. Here its result is
// given.

usePopupWindow();

const atClose = "Alpha[^1] bravo\n\n[^1]: the definition";
const typed = "Alpha[^1] bravo echo\n\n[^1]: the definition";

describe("the definition after Obsidian merged the popup's save", () => {
    it("stands there once when the popup has closed, and the typing stays", async () => {
        const result = await popupRound({
            note: atClose.split("\n"),
            caret: { line: 0, ch: 9 },
            name: "1",
            popupText: "the definition",
            savedAtClose: atClose,
            edit: (editor) => {
                editor.setValue(`${typed}the definition`);
            },
        });
        // Before the fix: "[^1]: the definitionthe definition".
        expect(result).toBe(typed);
    });

    it.each([
        ["text added to a definition", "[^1]: a source, page 2", "[^1]: a source, page 2, page 2"],
        ["text that starts with a space", "[^1]:  the definition", "[^1]:  the definition the definition"],
        ["a second line", "[^1]: one\n    two", "[^1]: one\n    two\n    two"],
        ["a word put in the middle", "[^1]: a new source", "[^1]: a new new source"],
        ["a quoted definition", "> [^1]: the definition", "> [^1]: the definitionthe definition"],
    ])("stands there once: %s", (_, own, doubled) => {
        const note = (definition: string) => `Alpha[^1] bravo\n\n${definition}\n\nLast line.`;
        // the file holds a sync tool's line too, and Windows line endings
        const saved = `Added.\n${note(own)}`.replace(/\n/g, "\r\n");
        expect(withoutDoubledDefinition(`Added.\n${note(doubled)}`, saved, note(own), "1")).toBe(`Added.\n${note(own)}`);
    });

    it.each([
        ["it reads as it should", typed, atClose],
        ["somebody else changed the footnote in the file", `${typed}the definition`, `${atClose} by a sync tool`],
        ["the text on top is not a repeat", `${typed}, page 2`, atClose],
        ["the text was taken back out", "Alpha[^1] bravo\n\n[^1]: ", atClose],
        ["the footnote is gone from the note", "Alpha bravo", atClose],
        ["the footnote is gone from the file", `${typed}the definition`, "Alpha bravo"],
    ])("is left alone when %s", (_, current, saved) => {
        expect(withoutDoubledDefinition(current, saved, atClose, "1")).toBeNull();
    });
});
