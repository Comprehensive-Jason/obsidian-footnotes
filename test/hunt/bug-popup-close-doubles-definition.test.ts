import { describe, expect, it } from "vitest";
import { TFile } from "obsidian";
import type { Vault } from "obsidian";

import type { MarkdownEmbed } from "../../src/editor/obsidian-internals";
import { confineEmbedWrites } from "../../src/commands/popup-embed-writes";

// BUG (the user's text is doubled): closing the popup soon after typing in
// it, with an edit to the note in that same moment, left the definition in
// the note twice: "[^1]: the definitionthe definition".
//
// Obsidian 1.16 saves the popup as it loses the focus. The note's own tab
// then reads the changed file. When the tab has unsaved typing, Obsidian
// merges three texts: the note as the tab last read or saved it, the note in
// the main editor, and the file. The main editor and the file both had the
// popup's text and the remembered note did not, so it counted as added twice.
//
// Seen in real Obsidian 1.16.2 on 2026-12-27, every time, by the smoke test
// "typing right after the popup closes is never wiped by the popup's own
// save (B31, 2026-09-16)". The tab's reload below repeats Obsidian's
// loadFileInternal; its merge is modelled for this one shape only, where
// each side adds text and nobody removes any.

const before = "Alpha[^1] bravo\n\n[^1]: ";
const joined = `${before}the definition`;

/** What `next` puts in where `base` had nothing: the text both share at the start and end, cut away. */
function addition(base: string, next: string): { at: number; text: string } {
    let start = 0;
    while (start < base.length && base[start] === next[start]) start++;
    let end = 0;
    while (end < base.length - start && base.at(-1 - end) === next.at(-1 - end)) end++;
    if (start + end !== base.length) throw new Error("this model only merges added text");
    return { at: start, text: next.slice(start, next.length - end) };
}

/** A note open in a tab, with the popup's embed on its footnote and `text` typed in the popup. */
function closingPopup(opts: { text?: string; shown?: string; onDisk?: string; lastSaved?: string; typedInNote?: boolean; failing?: boolean } = {}) {
    const file = Object.assign(new TFile(), { path: "note.md" });
    const typedNote = before + (opts.text ?? "the definition");
    let disk = opts.onDisk ?? before;
    let shown = opts.shown ?? typedNote;
    let tabFile = file;
    let whileWriting = () => {};
    // `dirty` is Obsidian's own flag for typing in the tab that it has not saved
    const view = {
        editor: { getValue: () => shown },
        lastSavedData: (opts.lastSaved ?? before) as string | null,
        dirty: opts.typedInNote ?? true,
    };
    const vault = {
        getAbstractFileByPath: () => file,
        process: (_: TFile, change: (data: string) => string) => {
            const changed = change(disk);
            whileWriting();
            if (opts.failing) return Promise.reject(new Error("the disk is full"));
            disk = changed;
            return Promise.resolve(disk);
        },
    } as unknown as Vault;
    const embed: MarkdownEmbed = {
        editable: true,
        before,
        after: "",
        heading: "",
        load() {},
        unload() {},
        loadFile: async () => {},
        showEditor() {},
        writeData: () => Promise.reject(new Error("Obsidian's own write must not run")),
    };
    confineEmbedWrites(embed, vault, "1", () => false, () => (tabFile === file ? view : null));
    return {
        view,
        disk: () => disk,
        shown: () => shown,
        popupSaves: () => embed.writeData?.(file, typedNote, before),
        /** While the popup's write is under way, the tab goes to another note, which reads `text`. */
        otherNoteMeanwhile(text: string) {
            whileWriting = () => {
                tabFile = Object.assign(new TFile(), { path: "other.md" });
                view.lastSavedData = text;
            };
        },
        /** The tab reads the changed file: it shows that, or merges it with unsaved typing. */
        tabReloads() {
            const base = view.lastSavedData ?? "";
            view.lastSavedData = disk;
            if (base === disk) return;
            if (!view.dirty) shown = disk;
            if (shown === disk) return;
            const added = addition(base, disk);
            // text added in front of the same place moves the other addition along
            const mine = shown.indexOf(base.slice(added.at, added.at + 10), added.at);
            const at = base.slice(added.at) === "" ? shown.length : mine;
            shown = shown.slice(0, at) + added.text + shown.slice(at);
        },
    };
}

describe("typing in the note just as the popup closes", () => {
    const typed = "Alpha[^1] bravo echo\n\n[^1]: the definition";

    it("leaves the definition there once", async () => {
        const popup = closingPopup({ shown: typed });
        await popup.popupSaves();
        popup.tabReloads();
        expect(popup.disk()).toBe(joined);
        // Before the fix: "[^1]: the definitionthe definition".
        expect(popup.shown()).toBe(typed);
    });

    it("leaves it there once when the popup's text starts with a space", async () => {
        const popup = closingPopup({ text: " the definition", shown: "Alpha[^1] bravo echo\n\n[^1]:  the definition" });
        await popup.popupSaves();
        popup.tabReloads();
        expect(popup.shown()).toBe("Alpha[^1] bravo echo\n\n[^1]:  the definition");
    });

    // The model's merge can only add one piece of text, so before the fix this
    // failed on the doubled definition, not on a lost sync change.
    it("still lets in what a sync tool added to the file", async () => {
        const popup = closingPopup({ shown: typed, onDisk: `Added.\n${before}` });
        await popup.popupSaves();
        popup.tabReloads();
        expect(popup.shown()).toBe(`Added.\n${typed}`);
    });

    it("leaves the tab's remembered note alone when the main editor lacks the popup's text, so Obsidian brings it in", async () => {
        const popup = closingPopup({ shown: before });
        await popup.popupSaves();
        expect(popup.view.lastSavedData).toBe(before);
    });

    // The popup's typing can put the text around the footnote back in the main
    // editor as the popup last read it, without a sync tool's change that the
    // tab had taken in. Nothing is unsaved then, so reading the file again
    // puts it right (review of pull request 86, 2026-12-27).
    it("lets a tab without unsaved typing read the file again when it shows an older note", async () => {
        const synced = `Added.\n${before}`;
        const popup = closingPopup({ onDisk: synced, lastSaved: synced, typedInNote: false });
        await popup.popupSaves();
        popup.tabReloads();
        expect(popup.shown()).toBe(`Added.\n${joined}`);
    });

    it("leaves the definition there once when the typing starts just after the write", async () => {
        const popup = closingPopup({ typedInNote: false });
        await popup.popupSaves();
        popup.view.dirty = true;
        popup.tabReloads();
        expect(popup.shown()).toBe(joined);
        expect(popup.view.lastSavedData).toBe(joined);
    });

    it("takes the text out of the remembered note again when the write fails, so the tab still saves it", async () => {
        const popup = closingPopup({ failing: true });
        await expect(popup.popupSaves()).rejects.toThrow("the disk is full");
        expect(popup.view.lastSavedData).toBe(before);
    });

    it("leaves another note's remembered text alone when the write fails after the tab has moved on", async () => {
        const popup = closingPopup({ failing: true });
        // the other note happens to read just as this one would have
        popup.otherNoteMeanwhile(joined);
        await expect(popup.popupSaves()).rejects.toThrow("the disk is full");
        expect(popup.view.lastSavedData).toBe(joined);
    });
});
