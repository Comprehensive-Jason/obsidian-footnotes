import { describe, expect, it } from "vitest";
import type { Vault } from "obsidian";

import { confineEmbedWrites } from "../../src/commands/popup-embed-writes";
import type { MarkdownEmbed } from "../../src/editor/obsidian-internals";

// BUG (typing lands in the wrong place): with the popup open and its text
// saved, a change to the note from outside made Obsidian's embed read the
// note again and start its editor afresh, which put the caret at the start.
// Typing " more" after "the definition" then gave " morethe definition"
// (three of three in Obsidian 1.16.2, 2026-12-27).
//
// Fix: the embed shows what it read as a change to the text already there,
// the way a note's own tab does. set(text, true) starts afresh, and
// set(text, false) changes only what differs. The embed here is a stand-in
// that writes down which of the two its editor was asked for.

const missing = "Obsidian's words for a missing footnote";

/** An open popup, and `reread`, what Obsidian's embed does when the file has changed. */
function openPopup() {
    const shown: { text: string; afresh: boolean }[] = [];
    const embed: MarkdownEmbed = {
        editable: true,
        subpathNotFound: false,
        editMode: {},
        load() {},
        unload() {},
        loadFile: async () => {},
        showEditor() {},
        set: (text, afresh) => {
            shown.push({ text, afresh: afresh === true });
        },
    };
    // rereading never goes to the vault
    const vault: unknown = {};
    confineEmbedWrites(embed, vault as Vault, "1");
    const reread = (text: string | null) => {
        embed.subpathNotFound = text === null;
        embed.set?.(text ?? missing, true);
        return shown.at(-1);
    };
    return { embed, reread };
}

describe("a popup that reads its note again", () => {
    it("keeps the caret, by changing the text that is there", () => {
        expect(openPopup().reread("the definition")).toEqual({ text: "the definition", afresh: false });
    });

    it("starts afresh as it opens, when there is no editor yet", () => {
        const { embed, reread } = openPopup();
        delete embed.editMode;
        expect(reread("the definition")?.afresh).toBe(true);
    });

    // Undo must not bring Obsidian's words for a missing footnote into the note.
    it("starts afresh when the footnote goes missing, and when it is back", () => {
        const { reread } = openPopup();
        expect(reread(null)).toEqual({ text: missing, afresh: true });
        expect(reread("the definition")?.afresh).toBe(true);
        expect(reread("the definition, changed")?.afresh).toBe(false);
    });
});
