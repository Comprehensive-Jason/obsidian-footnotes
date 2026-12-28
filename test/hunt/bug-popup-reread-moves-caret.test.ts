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
function reread(shown: string, text: string) {
    const editor = valueEditor(shown.replace("|", ""));
    editor.setCursor(editor.offsetToPos(shown.indexOf("|")));
    let keepsUndo = true;
    const embed: MarkdownEmbed = {
        editable: true,
        editMode: { editor },
        load() {},
        unload() {},
        loadFile: async () => {},
        showEditor() {},
        set: (next, afresh) => {
            if (!afresh && next === editor.getValue()) return;
            editor.setValue(next);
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
        ["the caret inside what changed", "one tw|o three", "one 22| three"],
        ["a line added above the caret", "one\ntwo|", "one\nnew\ntwo|"],
        ["an empty last line that Obsidian drops", "one\n|", "one|"],
        ["a text with nothing in common", "abc|", "xyz|"],
        ["an empty text", "abc|", "|"],
    ])("puts the caret back, with no undo past the change: %s", (_, shown, expected) => {
        expect(reread(shown, expected.replace("|", ""))).toEqual({ shows: expected, keepsUndo: false });
    });
});
