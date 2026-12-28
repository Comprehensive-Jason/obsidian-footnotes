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

/**
 * Opens a popup on `shown` (the caret at its "|"), has the embed read
 * `text`, and tells what the editor then shows, whether undo still
 * works, and what the embed takes for the text after the footnote.
 * `embedHas` is what else the embed holds, such as the text after the footnote.
 */
function reread(shown: string, text: string, broken: Partial<ReturnType<typeof valueEditor>> = {}, embedHas: Partial<MarkdownEmbed> = {}) {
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
    // not spread in, which would read a property that fails
    Object.defineProperties(embed, Object.getOwnPropertyDescriptors(embedHas));
    // reading again never goes to the vault
    const vault: unknown = {};
    confineEmbedWrites(embed, vault as Vault, "1");
    embed.set?.(text, true);
    const at = editor.posToOffset(editor.getCursor());
    return { shows: `${editor.getValue().slice(0, at)}|${editor.getValue().slice(at)}`, keepsUndo, get after() { return embed.after; } };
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
        ["an empty last line that is gone from the file", "one\n|", "one|"],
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

    // BUG (typing lands in the wrong place): Obsidian ends a footnote at its
    // last line with words. An empty last line, which Enter leaves in the
    // popup, counts for it as the text after the footnote. So the reread took
    // that line out of the popup, and the next words joined the line above:
    // "First point.Second point." (Obsidian 1.16.2, 2026-12-27).
    //
    // Fix: when the file still holds the popup's whole text, the popup is
    // left as it is, and the embed counts the rest as the popup's again.
    it.each([
        ["an empty last line", "one\n|", "one", "\t", "\n\t\n\nMore.\n", "\n\nMore.\n"],
        ["two empty last lines, the caret on the first", "one\n|\n", "one", "\t", "\n\t\n\t\n", "\n"],
        ["an empty last line that ends the file", "one\n|", "one", "\t", "\n\t", ""],
        ["an empty last line indented with spaces", "one\n|", "one", "    ", "\n    \n", "\n"],
        ["an empty last line with Windows line endings", "one\ntwo\n|", "one\r\ntwo", "\t", "\r\n\t\r\n", "\r\n"],
        ["an empty last line above a part with Windows line endings", "one\n|", "one", "\t", "\n\t\n\r\nMore.\r\n", "\n\r\nMore.\r\n"],
        ["nothing but an empty line", "\n|", "", "\t", "\n\t\n", "\n"],
        ["an empty last line under an emoji of several parts", "Yes \u{1F44D}\u{1F3FD}\n|", "Yes \u{1F44D}\u{1F3FD}", "\t", "\n\t\n", "\n"],
        ["a last line with only the mark of a quote", "one\n> two\n> |", "one\n> two", "\t", "\n\t> \n", "\n"],
    ])("is left as it is when the file still holds all of its text: %s", (_, shown, text, indent, after, left) => {
        expect(reread(shown, text, {}, { indent, after })).toEqual({ shows: shown, keepsUndo: true, after: left });
    });

    // What changed outside wins, and the text after the footnote stays whole.
    it.each([
        ["the empty line was taken away", "one\n|", "one|", "\n\nMore.\n"],
        ["one of two empty lines was taken away", "one\n\n|", "one|", "\n\t\n"],
        ["the empty line lost its indentation", "one\n|", "one|", "\n\n\n"],
        ["the line is indented but no longer empty", "one\n|", "one|", "\n\tnew\n"],
        ["the words above the empty line changed", "one 1\n|", "one 2|", "\n\t\n"],
    ])("shows the file's text, with no undo past the change, when %s", (_, shown, expected, after) => {
        expect(reread(shown, expected.replaceAll("|", ""), {}, { indent: "\t", after })).toEqual({ shows: expected, keepsUndo: false, after });
    });

    // Without the indentation, the blank line under any footnote would look
    // like the popup's own empty last line.
    it("shows the file's text when Obsidian does not tell the indentation or the text after the footnote", () => {
        expect(reread("one\n|", "one", {}, { after: "\n\nMore.\n" })).toEqual({ shows: "one|", keepsUndo: false, after: "\n\nMore.\n" });
        expect(reread("one\n|", "one", {}, { indent: "\t" })).toEqual({ shows: "one|", keepsUndo: false });
        const fails = {
            indent: "\t",
            get after(): string {
                throw new Error("not in this Obsidian");
            },
        };
        expect(reread("one\n|", "one", {}, fails)).toMatchObject({ shows: "one|", keepsUndo: false });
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
