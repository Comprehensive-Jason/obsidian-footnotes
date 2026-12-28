import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import type { Vault } from "obsidian";

import type { MarkdownEmbed, ReloadingView } from "../../src/editor/obsidian-internals";
import { confineEmbedWrites } from "../../src/commands/popup-embed-writes";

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
// save (B31, 2026-09-16)", which runs the real merge. The tab's half of a
// reload below repeats Obsidian's loadFileInternal; the merge only marks
// that it ran.

const label = "Alpha[^1] bravo\n\n[^1]: ";
const merged = "MERGED BY OBSIDIAN";

/** A note's tab. As in Obsidian, setData is the class's, not the tab's own. */
class Tab implements ReloadingView {
    lastSavedData: string | null;
    dirty = true;
    constructor(
        file: string,
        public shown: string,
    ) {
        this.lastSavedData = file;
    }
    getViewData() {
        return this.shown;
    }
    setData(data: string, _clear: boolean) {
        this.shown = data;
    }
    reads(file: string) {
        const last = this.lastSavedData;
        this.lastSavedData = file;
        if (last === file) return;
        if (this.dirty && this.shown === file) return;
        this.setData(this.dirty && this.shown !== last ? merged : file, false);
    }
}

/** The popup on a footnote whose text is empty in the file, over a tab showing `shown`. */
function popupOver(shown: string, opts: { before?: string; after?: string; onDisk?: string } = {}) {
    const { before = label, after = "" } = opts;
    const file = Object.assign(new TFile(), { path: "note.md" });
    const disk = { text: opts.onDisk ?? before + after, failing: false };
    const tab = new Tab(before + after, shown);
    const inTab = { note: true };
    const vault = {
        getAbstractFileByPath: () => file,
        process: (_: TFile, change: (data: string) => string) => {
            const changed = change(disk.text);
            if (disk.failing) return Promise.reject(new Error("the disk is full"));
            disk.text = changed;
            return Promise.resolve(changed);
        },
    } as unknown as Vault;
    const embed: MarkdownEmbed = {
        editable: true,
        before,
        after,
        heading: "",
        lastSavedData: before + after,
        load() {},
        unload() {},
        loadFile: async () => {},
        showEditor() {},
        writeData: () => Promise.reject(new Error("Obsidian's own write must not run")),
    };
    confineEmbedWrites(embed, vault, "1", () => false, () => (inTab.note ? tab : null));
    return {
        tab,
        disk,
        inTab,
        /** The popup saves `text`, as the embed's save() does it. */
        async saves(text: string) {
            const last = embed.lastSavedData ?? "";
            const joined = before + text + after;
            embed.data = embed.lastSavedData = joined;
            await embed.writeData?.(file, joined, last);
        },
    };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("typing in the note just as the popup closes", () => {
    const typed = "Alpha[^1] bravo echo\n\n[^1]: the definition";

    it.each([
        ["a definition", label, "the definition", ""],
        ["text that starts with a space", label, " the definition", ""],
        ["a second line", label, "one\n    two", "\n\nLast line."],
        ["an empty line at its end", label, "one\n    ", "\n\nLast line."],
        ["a quoted definition", "Alpha[^1] bravo\n\n> [^1]: ", "the definition", ""],
        // a merge that doubled the "-" would end the footnote on another line
        ["a list item in a definition in a list", "Alpha[^1] bravo\n\n- [^1]: ", "alpha\n    \t- source", "\n- item two"],
        ["text under its label in a list", "Alpha[^1] bravo\n\n- [^1]: ", "\n    source", "\n- item two"],
    ])("keeps the note as it is on the screen: %s", async (_, before, text, after) => {
        const shown = `${before}${text}${after}`.replace("bravo", "bravo echo");
        const popup = popupOver(shown, { before, after });
        await popup.saves(text);
        popup.tab.reads(popup.disk.text);
        expect(popup.disk.text).toBe(before + text + after);
        expect(popup.tab.shown).toBe(shown);
    });

    it("keeps what is typed in the footnote itself after that, a repeated letter too", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        popup.tab.shown = `${typed}n`;
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(`${typed}n`);
    });

    it("keeps it through two saves that the tab reads as one, and as two", async () => {
        for (const readsBoth of [false, true]) {
            const popup = popupOver(typed.replace("the definition", "the"));
            await popup.saves("the");
            const first = popup.disk.text;
            popup.tab.shown = typed;
            await popup.saves("the definition");
            if (readsBoth) popup.tab.reads(first);
            popup.tab.reads(popup.disk.text);
            expect(popup.tab.shown).toBe(typed);
        }
    });
});

describe("Obsidian's own reload goes on", () => {
    const typed = `${label}the definition`.replace("bravo", "bravo echo");

    it("when a sync tool changed the file before the popup's save", async () => {
        const popup = popupOver(typed, { onDisk: `Added.\n${label}` });
        await popup.saves("the definition");
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(merged);
    });

    it("when a sync tool changed the file after the popup's save", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        popup.tab.reads(`Added.\n${label}`);
        expect(popup.tab.shown).toBe(merged);
    });

    it("when the main editor does not show the popup's text", async () => {
        const popup = popupOver(label.replace("bravo", "bravo echo"));
        await popup.saves("the definition");
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(merged);
    });

    it("when the tab has nothing unsaved: it shows the file", async () => {
        const popup = popupOver(`${label}the definition`.replace("bravo", "older"));
        popup.tab.dirty = false;
        await popup.saves("the definition");
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(`${label}the definition`);
    });

    it("when the popup's save failed", async () => {
        const popup = popupOver(typed);
        popup.disk.failing = true;
        await expect(popup.saves("the definition")).rejects.toThrow("the disk is full");
        popup.tab.reads(`${label}the definition`);
        expect(popup.tab.shown).toBe(merged);
    });

    it("when the tab has gone to another note", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        popup.inTab.note = false;
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(merged);
    });

    it("once two seconds have passed, and the tab has its own setData back", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        expect(Object.keys(popup.tab)).toContain("setData");
        vi.advanceTimersByTime(2000);
        expect(Object.keys(popup.tab)).not.toContain("setData");
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(merged);
    });

    it("when another plugin has put its own setData on top, which stays", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        const view: ReloadingView = popup.tab;
        const ours = view.setData;
        const theirs = (data: string, clear: boolean) => ours?.(data, clear);
        view.setData = theirs;
        vi.advanceTimersByTime(2000);
        expect(view.setData).toBe(theirs);
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(merged);
    });
});
