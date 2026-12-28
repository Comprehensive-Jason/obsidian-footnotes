import { describe, expect, it } from "vitest";
import type { Vault } from "obsidian";

import { confineEmbedWrites } from "../../src/commands/popup-embed-writes";
import type { MarkdownEmbed } from "../../src/editor/obsidian-internals";
import { valueEditor } from "./popup";

// BUG (typing lands in the wrong place): with the popup open and its text
// saved, a change to the note from outside made Obsidian's embed read the
// note again and start its editor afresh, which put the caret at the start.
// Typing " more" after "the definition" then gave " morethe definition"
// (three of three in Obsidian 1.16.2, 2026-12-27).
//
// Fix: an editor that shows the text already is left as it is, and one that
// has to start afresh gets its caret back. It does start afresh when the
// footnote's own text changed: a first fix changed the text in place, and
// then one undo brought the text from before the outside change back into
// the note (review of pull request 88).
//
// The embed here is a stand-in: set(text, true) starts its editor afresh,
// with the caret at the start and no undo history, and set(text, false)
// changes only what differs.

/** Opens a popup on `shown` (the caret at its "|"), has the embed read `text`, and tells what the editor then shows and whether undo still works. */
function reread(shown: string, text: string, broken: Partial<ReturnType<typeof valueEditor>> = {}) {
    const editor = valueEditor(shown.replaceAll("|", ""));
    editor.setCursor(editor.offsetToPos(shown.indexOf("|")));
    let keepsUndo = true;
    const embed: MarkdownEmbed = {
        editable: true,
        editMode: { editor: { ...editor, ...broken } },
        load() {},
        unload() {},
        loadFile: async () => {},
        showEditor() {},
        set: (next, afresh) => {
            // the editor holds plain line breaks, whatever the note has
            const lines = next.replace(/\r\n/g, "\n");
            if (!afresh && lines === editor.getValue()) return;
            editor.setValue(lines);
            if (!afresh) return;
            editor.setCursor({ line: 0, ch: 0 });
            keepsUndo = false;
        },
    };
    // reading again never goes to the vault
    const vault: unknown = {};
    confineEmbedWrites(embed, vault as Vault, "1");
    embed.set?.(text, true);
    const at = editor.posToOffset(editor.getCursor());
    return { shows: `${editor.getValue().slice(0, at)}|${editor.getValue().slice(at)}`, keepsUndo };
}

describe("a popup that reads its note again", () => {
    it("is left as it is when the footnote's text is the same", () => {
        expect(reread("the defi|nition", "the definition")).toEqual({ shows: "the defi|nition", keepsUndo: true });
    });

    it.each([
        ["a change before the caret", "Year 2025, spring|", "Year 2026, spring|"],
        ["a change after the caret", "Year| 2025", "Year| 2026"],
        ["words added at the caret", "one two|", "one two| three"],
        ["words taken away before the caret", "one two three|", "one three|"],
        ["changes on both sides, so back to the start", "TODO: |Check 2025.", "|Check 2026."],
        ["a line added above the caret", "one\ntwo|", "one\nnew\ntwo|"],
        ["an empty last line that Obsidian drops", "one\n|", "one|"],
        ["a text with nothing in common", "abc|", "xyz|"],
        ["an empty text", "abc|", "|"],
        // the two emoji end in the same half of a character
        ["another emoji after the caret", "A|\u{1F914}", "|B\u{1F514}"],
        ["another flag after the caret", "From |\u{1F1FA}\u{1F1F8}", "|\u{1F1EA}\u{1F1F8}"],
        ["a skin tone for the thumb before the caret", "Yes \u{1F44D}|", "Yes \u{1F44D}\u{1F3FD}|"],
    ])("puts the caret back, with no undo past the change: %s", (_, shown, expected) => {
        expect(reread(shown, expected.replaceAll("|", ""))).toEqual({ shows: expected, keepsUndo: false });
    });

    it("counts Windows line breaks as the editor does", () => {
        expect(reread("one\n|\u{1F600}", "one\r\n\u{1F600}")).toEqual({ shows: "one\n|\u{1F600}", keepsUndo: true });
        expect(reread("one\ntwo| three", "ONE\r\ntwo three").shows).toBe("ONE\ntwo| three");
    });

    // The text must be shown even when the caret can't be read or put back:
    // a popup left with the old text would save it over the new.
    it.each(["getValue", "getCursor", "posToOffset", "offsetToPos", "setCursor"] as const)("shows the new text when the editor's %s fails", (method) => {
        const fails = () => {
            throw new Error("not in this Obsidian");
        };
        expect(reread("Year 2025|", "Year 2026", { [method]: fails })).toEqual({ shows: "|Year 2026", keepsUndo: false });
    });
});
