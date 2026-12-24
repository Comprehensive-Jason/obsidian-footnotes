import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownView, TFile } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { openFootnotePopup, settleFootnotePopupWithFeedback, toggleCloseFootnotePopup } from "../../src/commands/footnote-popup";
import { codeMirrorEditor } from "../helpers/codemirror-editor";

// BUG (data loss): a change made to the note from outside while the footnote
// popup is open is wiped by the popup's own save.
//
// The user types in the popup. Before two seconds have passed, Obsidian Sync
// (or a plugin that keeps a "modified" date) writes the note. Obsidian's
// embed, which the popup is made of, does not take that change in while it
// holds unsaved typing. It then saves the whole note as it last read it, and
// the outside change is gone, with nothing said. Obsidian 1.16 also saves as
// soon as the popup loses the focus. In the meantime every key typed in the
// popup shows the old note in the main editor, which saves that when the tab
// goes to another note.
//
// Found 2026-12-24 in real Obsidian 1.15.1 and 1.16.2. The fix for the save
// itself is pinned by bug-popup-own-save-wipes-changes-on-disk; this file
// runs the whole popup, with the embed's other half (what it shows in the
// main editor) and the popup's close (live check "typing on in the popup
// after a sync tool's change, then going to another note, keeps both").
//
// Source of truth: the embed's class in Obsidian's app.js, read in both
// versions; the stand-in below repeats its save(), writeData(), and
// onFileChanged() line by line. Typing in the note itself, without a popup,
// keeps both changes.

const note = "Text[^1].\n\n[^1]: a source\n\nLast line.";
const labelEnd = note.indexOf("a source");
const added = "Added by a sync tool.\n\n";

function fakeEl(): Record<string, unknown> {
    const el: Record<string, unknown> = { offsetHeight: 0, style: {}, createDiv: () => fakeEl(), querySelector: () => null, contains: () => false };
    for (const name of ["setCssProps", "addClass", "removeClass", "remove", "empty"]) el[name] = () => {};
    return el;
}

type Changed = (file: TFile, text: string) => void;

/** The note in a tab, with the popup open on its "[^1]" whose text is `popupText`, `before` being the note up to that text. */
async function popupOn(start: string, before: string, popupText: string) {
    let disk = start;
    let shown = codeMirrorEditor(start, [{ anchor: 6, head: 6 }]);
    const editor = new Proxy({ focus() {}, setCursor() {} }, { get: (target, key): unknown => Reflect.get(key in target ? target : shown.editor, key) });
    const win = {
        setTimeout: (run: () => void, ms?: number) => window.setTimeout(run, ms),
        innerWidth: 1200,
        innerHeight: 900,
        ResizeObserver: class {
            observe() {}
            disconnect() {}
        },
        getSelection: () => null,
        getComputedStyle: () => ({}),
    };
    const ownerDocument = { body: { createDiv: () => fakeEl() }, defaultView: win, activeElement: null, addEventListener() {}, removeEventListener() {} };
    const file = Object.assign(Object.create(TFile.prototype) as TFile, { path: "note.md" });
    const listeners = new Set<Changed>();
    /** Obsidian has read the file again: the main editor shows it, and the cache tells everyone. */
    const noticed = () => {
        shown = codeMirrorEditor(disk, [{ anchor: 0, head: 0 }]);
        for (const listener of [...listeners]) listener(file, disk);
    };
    const vault = {
        failing: false,
        cachedRead: () => Promise.resolve(disk),
        getAbstractFileByPath: () => file,
        modify: (_: TFile, text: string) => {
            disk = text;
            return Promise.resolve();
        },
        process: (_: TFile, change: (text: string) => string) => {
            if (vault.failing) return Promise.reject(new Error("the disk is full"));
            disk = change(disk);
            return Promise.resolve(disk);
        },
    };
    let typed = popupText;
    const indent = "    ";
    const embed = {
        text: popupText,
        dirty: false,
        subpathNotFound: false,
        heading: "",
        indent,
        before,
        after: start.slice(before.length + popupText.replace(/\n/g, `\n${indent}`).length),
        data: start,
        lastSavedData: start as string | null,
        savePromise: null as Promise<void> | null,
        load() {
            listeners.add((_, text) => {
                if (text !== embed.data && !embed.dirty) embed.lastSavedData = embed.data = text;
            });
        },
        unload() {},
        showEditor() {},
        loadFile: () => Promise.resolve(),
        editMode: { editor: { focus() {}, setCursor() {}, getValue: () => typed, lastLine: () => 0, getLine: () => typed } },
        async save(text: string, write = false) {
            embed.text = text;
            embed.dirty = !write;
            if (embed.subpathNotFound) return;
            let whole = (embed.data = embed.before + text.replace(/\n/g, `\n${indent}`) + embed.after);
            // Obsidian's quick preview: the main editor shows the join
            shown = codeMirrorEditor(whole, [{ anchor: 0, head: 0 }]);
            if (!write) return;
            while (embed.savePromise !== null) await embed.savePromise.catch(() => {});
            whole = embed.data;
            if (embed.lastSavedData !== whole && embed.lastSavedData !== null) {
                const last = embed.lastSavedData;
                embed.lastSavedData = whole;
                embed.savePromise = embed.writeData(file, whole, last);
                try {
                    await embed.savePromise;
                } finally {
                    embed.savePromise = null;
                }
            }
        },
        writeData: (target: TFile, whole: string, _last: string): Promise<void> => vault.modify(target, whole),
    };
    const app = {
        workspace: { getActiveViewOfType: () => view, on: () => ({}), offref() {}, getLeavesOfType: () => [] },
        keymap: { pushScope() {}, popScope() {} },
        scope: {},
        vault,
        metadataCache: {
            on: (_: string, listener: Changed) => {
                listeners.add(listener);
                return listener;
            },
            offref: (listener: Changed) => listeners.delete(listener),
        },
        embedRegistry: { embedByExtension: { md: () => embed } },
    };
    const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {
        app,
        editor,
        data: start,
        containerEl: { ownerDocument, contains: () => false },
        save: () => Promise.resolve(),
        // Obsidian saves the tab a moment later; here at once
        requestSave: () => {
            disk = shown.text();
        },
        getMode: () => "source",
    });
    view.file = file;
    await openFootnotePopup({ app, settings: { enablePopupEditor: true } } as unknown as FootnotePlugin, "1", () => {
        throw new Error("the popup fell back to the jump");
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    return {
        embed,
        vault,
        listeners,
        disk: () => disk,
        mainEditor: () => shown.text(),
        /** The popup's text becomes `text`, as after a key typed in it. */
        async type(text: string) {
            typed = text;
            await embed.save(text, false);
        },
        /** Something else writes the file; Obsidian has not noticed yet. */
        writeOutside(text: string) {
            disk = text;
        },
        noticed,
        /** The embed's own save, two seconds after a key, or when the popup loses the focus. */
        async autosave() {
            await embed.save(embed.text, true);
        },
        async close() {
            expect(toggleCloseFootnotePopup()).toBe(true);
            await settleFootnotePopupWithFeedback();
        },
    };
}

const popupOnNote = () => popupOn(note, note.slice(0, labelEnd), "a source");

beforeEach(() => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal(
        "MutationObserver",
        class {
            observe() {}
            disconnect() {}
        },
    );
});
afterEach(async () => {
    toggleCloseFootnotePopup();
    await settleFootnotePopupWithFeedback();
    vi.unstubAllGlobals();
});

describe("a change to the note from outside while the popup is open", () => {
    it("stays when the popup saves before Obsidian has noticed it", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside(added + note);
        await popup.autosave();
        // Before the fix the added line was gone.
        expect(popup.disk()).toBe(added + note.replace("a source", "a source, page 2"));
    });

    it("stays when Obsidian has noticed it and the user types on", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page");
        popup.writeOutside(added + note.replace("Last line.", "Last line, longer."));
        popup.noticed();
        await popup.type("a source, page 2");
        const both = `${added}Text[^1].\n\n[^1]: a source, page 2\n\nLast line, longer.`;
        // The main editor saves what it shows when its tab goes to another note.
        expect(popup.mainEditor()).toBe(both);
        await popup.autosave();
        expect(popup.disk()).toBe(both);
    });

    it("shows in the main editor at once, together with the popup's text", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside(added + note);
        popup.noticed();
        expect(popup.mainEditor()).toBe(added + note.replace("a source", "a source, page 2"));
    });

    it("stays through several saves, and the popup's empty last line does not grow", async () => {
        const popup = await popupOnNote();
        await popup.type("a source\n");
        await popup.autosave();
        for (let i = 1; i <= 3; i++) {
            await popup.type(`a source ${i}\n`);
            popup.writeOutside(`Date ${i}\n${popup.disk().replace(/^Date \d\n/, "")}`);
            if (i % 2) popup.noticed();
            await popup.autosave();
            popup.noticed();
        }
        expect(popup.disk()).toBe("Date 3\nText[^1].\n\n[^1]: a source 3\n    \n\nLast line.");
    });

    it("keeps the Windows line endings", async () => {
        const windows = note.replace(/\n/g, "\r\n");
        const popup = await popupOn(windows, windows.slice(0, windows.indexOf("a source")), "a source");
        await popup.type("a source\nand more");
        popup.writeOutside(`Added.\r\n\r\n${windows}`);
        await popup.autosave();
        expect(popup.disk()).toBe(`Added.\r\n\r\n${windows.replace("a source", "a source\r\n    and more")}`);
    });

    it("stays when the footnote's text starts on the line under its label", async () => {
        const under = "Text[^1].\n\n[^1]:\n    a source\n";
        const popup = await popupOn(under, under.slice(0, under.indexOf("a source")), "a source");
        await popup.type("a source, page 2");
        popup.writeOutside(added + under);
        await popup.autosave();
        expect(popup.disk()).toBe(added + under.replace("a source", "a source, page 2"));
    });

    it("stays when it took the popup's footnote out: the footnote is not brought back", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside("Text.\n\nLast line.");
        popup.noticed();
        await popup.type("a source, page 23");
        expect(popup.mainEditor()).toBe("Text.\n\nLast line.");
        await popup.autosave();
        await popup.close();
        expect(popup.disk()).toBe("Text.\n\nLast line.");
        expect(popup.mainEditor()).toBe("Text.\n\nLast line.");
    });

    it("may take the footnote out and put it back, as a sync tool that writes a file in two steps does", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside("");
        popup.noticed();
        popup.writeOutside(added + note);
        popup.noticed();
        await popup.autosave();
        expect(popup.disk()).toBe(added + note.replace("a source", "a source, page 2"));
    });
});

describe("the popup's own save", () => {
    it("writes just what Obsidian joined when nothing else touched the note (characterization)", async () => {
        const popup = await popupOnNote();
        await popup.type("a source\n\nand more\n");
        await popup.autosave();
        expect(popup.disk()).toBe(note.replace("a source", "a source\n    \n    and more\n    "));
    });

    // The laptop's first version of the fix found the footnote's text by
    // reading the note, and an empty last line is no part of a definition:
    // each Enter with a pause after it left one more line behind (seen in
    // real Obsidian 1.16.2, 2026-12-24).
    it("leaves no empty lines behind when the user presses Enter, pauses, and types on", async () => {
        const popup = await popupOnNote();
        for (const text of ["a source\n", "a source\na\n", "a source\na\nb"]) {
            await popup.type(text);
            await popup.autosave();
            popup.noticed();
        }
        expect(popup.disk()).toBe(note.replace("a source", "a source\n    a\n    b"));
    });

    it("keeps the Windows line endings, and leaves no empty lines behind there either", async () => {
        const windows = note.replace(/\n/g, "\r\n");
        const popup = await popupOn(windows, windows.slice(0, windows.indexOf("a source")), "a source");
        await popup.type("a source\n");
        await popup.autosave();
        await popup.type("a source\nand more");
        await popup.autosave();
        expect(popup.disk()).toBe(windows.replace("a source", "a source\r\n    and more"));
    });

    it("keeps the popup's text when the save fails, for the next save or the close", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.vault.failing = true;
        await expect(popup.autosave()).rejects.toThrow("the disk is full");
        await popup.close();
        expect(popup.mainEditor()).toBe(note.replace("a source", "a source, page 2"));
    });

    // The main editor already shows the text by then, so closing the popup
    // changed nothing there, and Obsidian 1.15 never saved the tab: the last
    // words were on the screen and not in the file, where the next change
    // from outside wiped them (seen in real Obsidian 1.15.1, 2026-12-24).
    it("is not needed: closing the popup right after typing puts the text in the file", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        await popup.close();
        expect(popup.disk()).toBe(note.replace("a source", "a source, page 2"));
    });

    it("is waited for when the popup closes while it runs", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        let finish = () => {};
        const process = popup.vault.process;
        popup.vault.process = async (file, change) => {
            await new Promise<void>((resolve) => {
                finish = resolve;
            });
            return process(file, change);
        };
        const saving = popup.autosave();
        let settled = false;
        const closing = popup.close().then(() => {
            settled = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(settled).toBe(false);
        finish();
        await saving;
        await closing;
        expect(popup.disk()).toBe(note.replace("a source", "a source, page 2"));
    });

    it("stops listening to the note once the popup is closed", async () => {
        const popup = await popupOnNote();
        const open = popup.listeners.size;
        await popup.close();
        expect(popup.listeners.size).toBe(open - 1);
    });
});
