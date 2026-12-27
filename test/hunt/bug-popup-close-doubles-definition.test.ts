import { describe, expect, it } from "vitest";
import { TFile } from "obsidian";

import { keepDefinitionOnce } from "../../src/commands/popup-embed-writes";
import type { ReloadingView } from "../../src/editor/obsidian-internals";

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

/** A tab showing `shown`, as Obsidian's text view does it: setData is the class's, not the tab's own. */
class Tab implements ReloadingView {
    file: TFile | null = Object.assign(new TFile(), { path: "note.md" });
    lastSavedData: string | null = null;
    constructor(public shown: string) {}
    getViewData() {
        return this.shown;
    }
    setData(data: string, _clear: boolean) {
        this.shown = data;
    }
    /** Obsidian has read `onDisk`, and shows `merged`. */
    reads(onDisk: string, merged: string, clear = false) {
        this.lastSavedData = onDisk;
        this.setData(merged, clear);
    }
}

function popupClosedOver(shown: string) {
    const tab = new Tab(shown);
    if (!tab.file) throw new Error("the tab has a note");
    return { tab, end: keepDefinitionOnce(tab, tab.file, "1") };
}

const note = (definition: string, added = "") => `${added}Alpha[^1] bravo\n\n${definition}\n\nLast line.`;

describe("Obsidian's merge of the popup's save with typing in the note", () => {
    it.each([
        ["a new definition", "[^1]: the definition", "[^1]: the definitionthe definition"],
        ["text added to a definition", "[^1]: a source, page 2", "[^1]: a source, page 2, page 2"],
        ["text that starts with a space", "[^1]:  the definition", "[^1]:  the definition the definition"],
        ["a second line", "[^1]: one\n    two", "[^1]: one\n    two\n    two"],
        ["changes in two places", "[^1]: a new source, page 2", "[^1]: a new new source, page 2, page 2"],
        ["a quoted definition", "> [^1]: the definition", "> [^1]: the definitionthe definition"],
    ])("has %s once, and keeps the typing and a sync tool's change", (_, once, twice) => {
        const typed = (text: string) => text.replace("bravo", "bravo echo");
        const { tab } = popupClosedOver(typed(note(once)));
        tab.reads(note(once, "Added.\n"), typed(note(twice, "Added.\n")));
        expect(tab.shown).toBe(typed(note(once, "Added.\n")));
    });

    it("keeps the file's Windows line endings", () => {
        const windows = (text: string) => text.replace(/\n/g, "\r\n");
        const { tab } = popupClosedOver(note("[^1]: one\n    two"));
        tab.reads(windows(note("[^1]: one\n    two")), windows(note("[^1]: one\n    two\n    two", "Added.\n")));
        expect(tab.shown).toBe(windows(note("[^1]: one\n    two", "Added.\n")));
    });

    it.each([
        ["the file has another text for the footnote", note("[^1]: mine"), note("[^1]: a sync tool's"), note("[^1]: a sync tool's mine")],
        ["the note no longer has the footnote", "Alpha bravo", note("[^1]: mine"), note("[^1]: mine", "Added.\n")],
        ["the file no longer has the footnote", note("[^1]: mine"), "Alpha bravo", "Alpha bravo echo"],
    ])("is left as Obsidian made it when %s", (_, shown, onDisk, merged) => {
        const { tab } = popupClosedOver(shown);
        tab.reads(onDisk, merged);
        expect(tab.shown).toBe(merged);
    });

    it("is left as Obsidian made it when the tab has gone to another note", () => {
        const { tab } = popupClosedOver(note("[^1]: mine"));
        tab.file = Object.assign(new TFile(), { path: "other.md" });
        tab.reads(note("[^1]: mine"), note("[^1]: minemine"));
        expect(tab.shown).toBe(note("[^1]: minemine"));
    });
});

describe("the tab's setData", () => {
    it("is the class's own again afterwards", () => {
        const { tab, end } = popupClosedOver(note("[^1]: mine"));
        expect(Object.keys(tab)).toContain("setData");
        end();
        expect(Object.keys(tab)).not.toContain("setData");
    });

    it("stays another plugin's when that came on top, and then merges are Obsidian's own again", () => {
        const { tab, end } = popupClosedOver(note("[^1]: mine"));
        const view: ReloadingView = tab;
        const ours = view.setData;
        const theirs = (data: string, clear: boolean) => ours?.(data, clear);
        view.setData = theirs;
        end();
        expect(view.setData).toBe(theirs);
        tab.reads(note("[^1]: mine"), note("[^1]: minemine"));
        expect(tab.shown).toBe(note("[^1]: minemine"));
    });
});
