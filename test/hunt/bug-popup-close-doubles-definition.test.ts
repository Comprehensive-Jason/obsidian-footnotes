import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import type { Vault } from "obsidian";

import type { MarkdownEmbed, ReloadingView } from "../../src/editor/obsidian-internals";
import { confineEmbedWrites, stopWatchingTabs } from "../../src/commands/popup-embed-writes";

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
    /** An edit, in this tab or in another one with the note, goes to every tab with it. */
    hearsOfTyping(note: string) {
        this.setData(note, false);
    }
    /** The tab reads the file; `merge` is what Obsidian makes of it and the unsaved typing. */
    reads(file: string, merge = merged) {
        const last = this.lastSavedData;
        this.lastSavedData = file;
        if (last === file) return;
        if (this.dirty && this.shown === file) return;
        this.setData(this.dirty && this.shown !== last ? merge : file, false);
    }
}

/** The popup on a footnote whose text is empty in the file, over a tab showing `shown`. */
function popupOver(shown: string, opts: { before?: string; after?: string; onDisk?: string; tab?: Tab; confine?: typeof confineEmbedWrites } = {}) {
    const { before = label, after = "" } = opts;
    const file = Object.assign(new TFile(), { path: "note.md" });
    const disk = { text: opts.onDisk ?? before + after, failing: false };
    const tab = opts.tab ?? new Tab(before + after, shown);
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
    (opts.confine ?? confineEmbedWrites)(embed, vault, "1", () => false, () => (inTab.note ? tab : null));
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

    it("keeps it when Obsidian passes the typing on before the tab reads the file", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        popup.tab.hearsOfTyping(typed);
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(typed);
    });

    // Obsidian's merge can give the file's text and nothing of the typing,
    // when a long definition was replaced by a short one (review of pull
    // request 86, with Obsidian's own merge)
    it("keeps the typing when Obsidian's merge would drop it", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        popup.tab.reads(popup.disk.text, popup.disk.text);
        expect(popup.tab.shown).toBe(typed);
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

    // the popup shows its own copy of the note in the main editor, so a
    // paragraph that only the tab had read is gone from it by then
    it("when the tab had read a sync tool's change that the popup had not", async () => {
        const synced = `${label}\n\nAdded.`;
        const popup = popupOver(typed, { onDisk: synced });
        popup.tab.lastSavedData = synced;
        await popup.saves("the definition");
        expect(popup.disk.text).toBe(`${label}the definition\n\nAdded.`);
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

    it("when a sync tool puts the file back and forth", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        const saved = popup.disk.text;
        popup.tab.reads(saved);
        popup.tab.reads(label);
        popup.tab.reads(saved);
        expect(popup.tab.shown).toBe(merged);
    });

    // the tab can take the popup's save in without calling setData: when it
    // shows that text already, or by saving it itself (review of pull
    // request 86, with Obsidian's own reload)
    it.each(["reads", "saves"])("when a sync tool puts the file back and forth after a tab that %s it quietly", async (how) => {
        const popup = popupOver(`${label}the definition`);
        await popup.saves("the definition");
        const saved = popup.disk.text;
        if (how === "reads") popup.tab.reads(saved);
        else popup.tab.lastSavedData = saved;
        popup.tab.reads(label, label);
        popup.tab.shown = label.replace("bravo", "bravo echo");
        popup.tab.reads(saved);
        expect(popup.tab.shown).toBe(merged);
    });

    it("when a second pane is typed in, after the tab has read the popup's save", async () => {
        const saved = `${label}the definition`;
        for (const shown of [typed, saved]) {
            const popup = popupOver(shown);
            await popup.saves("the definition");
            // a tab that shows the file already takes it in without setData
            popup.tab.reads(popup.disk.text);
            expect(popup.tab.shown).toBe(shown);
            await Promise.resolve();
            for (const note of [`${shown}, page 1`, `${shown}, page 12`]) {
                popup.tab.hearsOfTyping(note);
                expect(popup.tab.shown).toBe(note);
            }
        }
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

    it("once two seconds have passed since the later of two popups on one tab", async () => {
        const first = popupOver(typed);
        await first.saves("the definition");
        vi.advanceTimersByTime(1500);
        first.tab.reads(first.disk.text);
        const second = popupOver("", { before: `${label}the definition\n[^2]: `, tab: first.tab });
        first.tab.lastSavedData = second.disk.text;
        first.tab.shown = `${typed}\n[^2]: more`;
        await second.saves("more");
        vi.advanceTimersByTime(1500);
        expect(Object.keys(first.tab)).toContain("setData");
        vi.advanceTimersByTime(500);
        expect(Object.keys(first.tab)).not.toContain("setData");
    });

    it("once the plugin is turned off, and the tab has its own setData back", async () => {
        const popup = popupOver(typed);
        await popup.saves("the definition");
        stopWatchingTabs();
        expect(Object.keys(popup.tab)).not.toContain("setData");
        expect(vi.getTimerCount()).toBe(0);
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(merged);
    });

    it("after the plugin was reloaded halfway through a save, and used again", async () => {
        const first = popupOver(typed);
        await first.saves("the definition");
        vi.resetModules();
        const reloaded = await import("../../src/commands/popup-embed-writes");
        vi.advanceTimersByTime(400);
        const second = popupOver(typed, { tab: first.tab, confine: reloaded.confineEmbedWrites });
        first.tab.lastSavedData = label;
        await second.saves("the definition");
        vi.advanceTimersByTime(2000);
        expect(Object.keys(first.tab)).not.toContain("setData");
        expect(Object.getOwnPropertyDescriptor(first.tab, "lastSavedData")).toMatchObject({ value: label, writable: true });
    });

    // a half-placed watch would stop the tab from saving at all (review of
    // pull request 86)
    it("when another plugin's setData cannot be replaced, and the tab is left as it was", async () => {
        const popup = popupOver(typed);
        const theirs = (data: string) => {
            popup.tab.shown = data;
        };
        Object.defineProperty(popup.tab, "setData", { configurable: true, value: theirs });
        await popup.saves("the definition");
        expect(popup.disk.text).toBe(`${label}the definition`);
        expect(Object.getOwnPropertyDescriptor(popup.tab, "lastSavedData")).toMatchObject({ value: label, writable: true });
        popup.tab.reads(popup.disk.text);
        expect(popup.tab.shown).toBe(merged);
    });

    it("when something else watches lastSavedData already, which stays", async () => {
        const popup = popupOver(typed);
        let theirs: string | null = label;
        const get = () => theirs;
        Object.defineProperty(popup.tab, "lastSavedData", {
            configurable: true,
            get,
            set: (value: string | null) => {
                theirs = value;
            },
        });
        await popup.saves("the definition");
        vi.advanceTimersByTime(2000);
        expect(Object.getOwnPropertyDescriptor(popup.tab, "lastSavedData")).toMatchObject({ get });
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
