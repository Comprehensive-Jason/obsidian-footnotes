import { describe, expect, it } from "vitest";
import { TFile } from "obsidian";
import type { Vault } from "obsidian";

import type { MarkdownEmbed } from "../../src/editor/obsidian-internals";
import { confineEmbedWrites } from "../../src/commands/popup-embed-writes";

// BUG (data loss): the popup's own save wipes what changed in its note on
// disk since the popup opened.
//
// The popup is Obsidian's embed, which keeps a copy of the note from when
// the popup opened and stops rereading it once there is typing it has not
// written. Its saves write that whole copy with the popup's text joined in,
// so a line that a sync tool or another plugin added in the meantime was
// wiped. On Obsidian 1.16 the embed also saves the moment its editor loses
// the keyboard, so opening the quick switcher was enough (live check "going
// to another note with the popup open keeps what a sync tool added to the
// popup's note", red on 1.16.2 only, 2026-12-24); on 1.15 its save two
// seconds after typing did the same (live check "the popup's own save two
// seconds after typing keeps what a sync tool added", red on both).
//
// Fix: the embed's one way to the disk, writeData, is replaced on the
// popup's embed, and puts only the popup's text into the note as the note
// reads on disk at that moment. The embed and the vault here are stand-ins
// with the parts the write uses (obsidian-internals.ts lists them).

const before = "This note[^1] has one.\n\n[^1]: ";
const after = "\n";
const joined = `${before}this definition typed in the popup${after}`;

/** A vault holding one note, `onDisk`, and the popup's embed on that note, as the embed read it when the popup opened. */
function popupOn(onDisk: string) {
    const file = Object.assign(new TFile(), { path: "note.md" });
    const disk = { text: onDisk, present: true };
    const vault = {
        getAbstractFileByPath: (path: string) => (path === file.path && disk.present ? file : null),
        process: (target: TFile, change: (data: string) => string) => {
            if (target !== file || !disk.present) return Promise.reject(new Error("no such file"));
            disk.text = change(disk.text);
            return Promise.resolve(disk.text);
        },
    } as unknown as Vault;
    const obsidiansWrites: string[] = [];
    const embed: MarkdownEmbed = {
        editable: true,
        before,
        after,
        heading: "",
        load() {},
        unload() {},
        loadFile: async () => {},
        showEditor() {},
        // Obsidian's own: the whole join, straight to disk
        writeData: (_file, data) => {
            obsidiansWrites.push(data);
            disk.text = data;
            return Promise.resolve();
        },
    };
    confineEmbedWrites(embed, vault, "1");
    // as the embed's save() does it: it takes the join for the saved note, then writes
    const write = (data: string) => {
        embed.data = embed.lastSavedData = data;
        return embed.writeData?.(file, data, before + after);
    };
    return { disk, embed, file, obsidiansWrites, write };
}

describe("the popup's own saves", () => {
    it("keep a line a sync tool added above the footnote since the popup opened", async () => {
        const popup = popupOn(`Added elsewhere.\n\n${before}${after}`);
        await popup.write(joined);
        expect(popup.disk.text).toBe(`Added elsewhere.\n\n${joined}`);
        expect(popup.obsidiansWrites).toEqual([]);
        // the embed holds the note as written, so it does not read it again
        // and put the popup's caret back at the start
        expect(popup.embed.data).toBe(popup.disk.text);
        expect(popup.embed.lastSavedData).toBe(popup.disk.text);
        expect(popup.embed.before).toBe(`Added elsewhere.\n\n${before}`);
        expect(popup.embed.after).toBe(after);
    });

    it("keep a definition another plugin added under the popup's own", async () => {
        const popup = popupOn(`${before}${after}[^2]: added under it\n`);
        await popup.write(joined);
        expect(popup.disk.text).toBe(`${joined}[^2]: added under it\n`);
    });

    it("keep the note's Windows line endings", async () => {
        const popup = popupOn(`Added elsewhere.\r\n\r\nThis note[^1] has one.\r\n\r\n[^1]: \r\n`);
        await popup.write(joined);
        expect(popup.disk.text).toBe("Added elsewhere.\r\n\r\nThis note[^1] has one.\r\n\r\n[^1]: this definition typed in the popup\r\n");
    });

    it("leave the note alone once its definition is gone, rather than bring it back", async () => {
        const popup = popupOn("The footnote was deleted meanwhile.\n");
        await popup.write(joined);
        expect(popup.disk.text).toBe("The footnote was deleted meanwhile.\n");
    });

    it("do not bring back a note deleted meanwhile", async () => {
        const popup = popupOn(`${before}${after}`);
        popup.disk.present = false;
        await popup.write(joined);
        expect(popup.obsidiansWrites).toEqual([]);
    });

    it("are left to Obsidian when the join does not have the shape the popup relies on", async () => {
        const popup = popupOn(`${before}${after}`);
        await popup.write("something else entirely\n");
        expect(popup.obsidiansWrites).toEqual(["something else entirely\n"]);
    });
});
