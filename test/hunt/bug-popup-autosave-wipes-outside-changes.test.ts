import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownView, TFile } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { dismissFootnotePopup, openFootnotePopup, settleFootnotePopupWithFeedback, toggleCloseFootnotePopup } from "../../src/commands/footnote-popup";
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
    const el: Record<string, unknown> = {
        offsetHeight: 0,
        style: {},
        createDiv: () => fakeEl(),
        querySelector: () => null,
        contains: () => false,
    };
    for (const name of ["setCssProps", "addClass", "removeClass", "remove", "empty"]) el[name] = () => {};
    return el;
}

type Changed = (file: TFile, text: string) => void;

/** The note `start` in a tab, with the popup open on a footnote whose text is `popupText`, `before` being the note up to that text. */
async function popupOn(
    start: string,
    before: string,
    popupText: string,
    opts: { footnoteId?: string; indent?: string } = {},
) {
    const footnoteId = opts.footnoteId ?? "1";
    const indent = opts.indent ?? "    ";
    let disk = start;
    let mainLastSaved = start;
    let shown = codeMirrorEditor(start, [{ anchor: 6, head: 6 }]);
    const editor = new Proxy(
        { focus() {}, setCursor() {} },
        { get: (target, key): unknown => Reflect.get(key in target ? target : shown.editor, key) },
    );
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
    const ownerDocument = {
        body: { createDiv: () => fakeEl() },
        defaultView: win,
        activeElement: null,
        addEventListener() {},
        removeEventListener() {},
    };
    const file = Object.assign(Object.create(TFile.prototype) as TFile, { path: "note.md" });
    const listeners = new Set<Changed>();
    let typed = popupText;

    /** The embed reads the file again, as its loadFileInternal() and loadContents() do. */
    const reloadEmbedFrom = (text: string) => {
        const last = embed.lastSavedData;
        embed.lastSavedData = text;
        if (last === text) return;
        const escaped = footnoteId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const m = new RegExp(`(^|\\n)((?:> ?)*\\[\\^${escaped}\\]: ?)(.*)`, "i").exec(text);
        embed.data = text;
        if (!m) {
            embed.subpathNotFound = true;
            return;
        }
        embed.subpathNotFound = false;
        const startOff = m.index + m[1].length + m[2].length;
        const bodyEnd = startOff + m[3].length;
        embed.before = text.slice(0, startOff);
        embed.text = m[3];
        typed = m[3];
        embed.after = text.slice(bodyEnd);
    };

    /** Obsidian has read the file again: the main editor shows it, and the cache tells everyone. */
    const noticed = () => {
        shown = codeMirrorEditor(disk, [{ anchor: 0, head: 0 }]);
        mainLastSaved = disk;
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
                if (text !== embed.data && !embed.dirty) reloadEmbedFrom(text);
            });
        },
        unload() {},
        showEditor() {},
        loadFile: () => Promise.resolve(),
        editMode: {
            editor: {
                focus() {},
                setCursor() {},
                getValue: () => typed,
                lastLine: () => 0,
                getLine: () => typed,
            },
        },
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
        // the note as the file has it, Windows line endings included, which the
        // editor's own text never has (read off real Obsidian 1.16.2)
        data: start,
        containerEl: { ownerDocument, contains: () => false },
        save: () => Promise.resolve(),
        // Obsidian saves the tab a moment later; here at once
        requestSave: () => {
            disk = shown.text();
            mainLastSaved = disk;
        },
        getMode: () => "source",
    });
    view.file = file;
    await openFootnotePopup({ app, settings: { enablePopupEditor: true } } as unknown as FootnotePlugin, footnoteId, () => {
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
        /** The main editor has read the file again; the cache, which tells the popup, is a moment behind. */
        mainEditorNoticed() {
            shown = codeMirrorEditor(disk, [{ anchor: 0, head: 0 }]);
            mainLastSaved = disk;
        },
        /** The embed's own save, two seconds after a key, or when the popup loses the focus. */
        async autosave() {
            await embed.save(embed.text, true);
        },
        /** The tab goes to another note: the main editor saves what it shows, and the popup closes. */
        async moveToOtherNote(otherText = "Other note.\n") {
            if (shown.text() !== mainLastSaved) {
                disk = shown.text();
                mainLastSaved = disk;
            }
            view.file = Object.assign(Object.create(TFile.prototype) as TFile, { path: "other.md" });
            shown = codeMirrorEditor(otherText, [{ anchor: 0, head: 0 }]);
            dismissFootnotePopup();
            await settleFootnotePopupWithFeedback();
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

    // Spaces and empty lines at the start of the popup are easy to mistake for
    // the label's own. An early version of the fix for the doubled definition
    // did, and broke both of these (review of pull request 86, 2026-12-27).
    it.each([
        ["a quoted definition moved to the line under its label", "> [^1]: ", "first", "\nsecond"],
        ["an Enter alone in an empty footnote", "[^1]: ", "", "\n"],
    ])("and the close put %s in once (characterization)", async (_, label, text, typed) => {
        const start = `Text[^1].\n\n${label}`;
        const popup = await popupOn(`${start}${text}\n\nLast line.`, start, text);
        await popup.type(typed);
        await popup.close();
        expect(popup.mainEditor()).toBe(`${start}${typed.replace(/\n/g, "\n    ")}\n\nLast line.`);
    });

    it("and the close take a space back out without touching the label's own (characterization)", async () => {
        const start = "Text[^1].\n\n[^1]:\n    ";
        const popup = await popupOn(`${start}a source\n\nLast line.`, start, "a source");
        await popup.type(" a source");
        await popup.autosave();
        await popup.type("a source");
        await popup.close();
        expect(popup.mainEditor()).toBe(`${start}a source\n\nLast line.`);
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

// Found by an independent review of the first version of this fix, each with a
// failing test (2026-12-24).
describe("the harder orders of events", () => {
    const slowFirstWrite = (popup: Awaited<ReturnType<typeof popupOnNote>>, when: "before" | "after") => {
        const control = { finish: () => {} };
        const process = popup.vault.process;
        let calls = 0;
        popup.vault.process = async (file, change) => {
            const slow = ++calls === 1;
            const wait = () => new Promise<void>((resolve) => (control.finish = resolve));
            if (slow && when === "before") await wait();
            const result = await process(file, change);
            if (slow && when === "after") await wait();
            return result;
        };
        return control;
    };

    it("keeps what is typed and saved while an earlier save is still running", async () => {
        const popup = await popupOnNote();
        const write = slowFirstWrite(popup, "before");
        await popup.type("a source 1");
        const first = popup.autosave();
        await popup.type("a source 12");
        const second = popup.autosave();
        write.finish();
        await first;
        await second;
        await popup.close();
        expect(popup.disk()).toBe(note.replace("a source", "a source 12"));
    });

    it("keeps an outside change that is noticed while a save is finishing", async () => {
        const popup = await popupOnNote();
        const write = slowFirstWrite(popup, "after");
        await popup.type("a source 1");
        const saving = popup.autosave();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await popup.type("a source 12");
        popup.writeOutside(added + popup.disk());
        popup.noticed();
        write.finish();
        await saving;
        await popup.type("a source 123");
        expect(popup.mainEditor()).toBe(added + note.replace("a source", "a source 123"));
        await popup.autosave();
        expect(popup.disk()).toBe(added + note.replace("a source", "a source 123"));
    });

    it("shows the popup what the file holds when the embed read an outside change during a save", async () => {
        const popup = await popupOnNote();
        const write = slowFirstWrite(popup, "before");
        await popup.type("a source 1");
        const saving = popup.autosave();
        popup.writeOutside(note.replace("a source", "their source"));
        popup.noticed();
        write.finish();
        await saving;
        popup.noticed();
        expect(popup.disk()).toBe(note.replace("a source", "a source 1"));
        expect(popup.embed.text).toBe("a source 1");
    });

    it("keeps an outside change when the tab goes to another note right after the popup's save", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside(added + note);
        await popup.autosave();
        await popup.moveToOtherNote();
        expect(popup.disk()).toBe(added + note.replace("a source", "a source, page 2"));
    });

    // Seen in real Obsidian 1.15.1: closing asked the embed for its join,
    // which showed the embed's old note in the main editor again.
    it("keeps an outside change when the popup closes before it was told of it", async () => {
        const popup = await popupOnNote();
        await popup.type("a source\n");
        popup.writeOutside(added + note);
        popup.mainEditorNoticed();
        await popup.close();
        // the edit in the main editor is saved by Obsidian (the live check
        // "closing the popup right after a sync tool's change keeps both")
        expect(popup.mainEditor()).toBe(added + note.replace("a source", "a source\n    "));
    });

    it("does not bring back an outside change that was taken back", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside(added + note);
        popup.noticed();
        popup.writeOutside(note);
        popup.noticed();
        await popup.type("a source, page 23");
        expect(popup.mainEditor()).toBe(note.replace("a source", "a source, page 23"));
        await popup.autosave();
        expect(popup.disk()).toBe(note.replace("a source", "a source, page 23"));
    });

    it("does not bring it back either when Obsidian has not noticed yet", async () => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside(added + note);
        popup.noticed();
        popup.writeOutside(note);
        await popup.autosave();
        expect(popup.disk()).toBe(note.replace("a source", "a source, page 2"));
    });

    // Obsidian's label takes in the line break but not the quote's ">", so
    // the popup's text starts with it (both shapes read off the embed in
    // real Obsidian 1.16.2).
    it.each([
        ["> [^1]: \n", "> a source"],
        ["> [^1]:\n", ">     a source"],
    ])("keeps the text of a quoted footnote that starts on the line under its label (%j, %j)", async (label, text) => {
        const quoted = `Text[^1].\n\n${label}${text}\n\nLast line.`;
        const popup = await popupOn(quoted, quoted.slice(0, quoted.indexOf(text)), text);
        await popup.type(`${text}, page 2`);
        popup.writeOutside(added + quoted);
        popup.noticed();
        await popup.type(`${text}, page 23`);
        await popup.close();
        expect(popup.disk()).toBe(added + quoted.replace("a source", "a source, page 23"));
    });

    it("leaves one empty line, not two, when the user presses Enter and closes the popup", async () => {
        const popup = await popupOnNote();
        await popup.type("a source\n");
        await popup.close();
        expect(popup.mainEditor()).toBe(note.replace("a source", "a source\n    "));
        expect(popup.disk()).toBe(note.replace("a source", "a source\n    "));
    });

    it("writes the second paragraph of a quoted footnote once", async () => {
        const quoted = "Text[^1].\n\n> [^1]: first\n\nLast line.";
        const popup = await popupOn(quoted, quoted.slice(0, quoted.indexOf("first")), "first");
        await popup.type("first\n\nsecond");
        await popup.autosave();
        await popup.type("the first\n\nsecond");
        popup.writeOutside(added + popup.disk());
        await popup.autosave();
        await popup.close();
        expect(popup.disk()).toBe(added + quoted.replace("first", "the first\n    \n    second"));
    });

    it.each(["noticed", "not noticed"])("keeps the popup's text when it saves while a sync tool has the file empty (%s)", async (how) => {
        const popup = await popupOnNote();
        await popup.type("a source, page 2");
        popup.writeOutside("");
        if (how === "noticed") popup.noticed();
        await popup.autosave();
        popup.writeOutside(added + note);
        popup.noticed();
        await popup.autosave();
        await popup.close();
        expect(popup.disk()).toBe(added + note.replace("a source", "a source, page 2"));
    });

    it("still saves after a formatter has taken the space after an empty footnote's label", async () => {
        const empty = "Text[^1].\n\n[^1]: \n\nLast line.";
        const popup = await popupOn(empty, empty.slice(0, empty.indexOf("[^1]: ") + 6), "");
        await popup.type("my source");
        popup.writeOutside(empty.replace("[^1]: ", "[^1]:"));
        popup.noticed();
        await popup.autosave();
        expect(popup.disk()).toBe("Text[^1].\n\n[^1]: my source\n\nLast line.");
    });

    it("still saves after the label's capitals have changed", async () => {
        const named = "Text[^Note].\n\n[^Note]: a source\n\nLast line.";
        const popup = await popupOn(named, named.slice(0, named.indexOf("a source")), "a source", { footnoteId: "Note" });
        await popup.type("a source, page 2");
        popup.writeOutside(named.replace("[^Note]:", "[^note]:"));
        popup.noticed();
        await popup.autosave();
        expect(popup.disk()).toBe("Text[^Note].\n\n[^note]: a source, page 2\n\nLast line.");
    });

    it("stops saving once everything is in the file, with Windows line endings too", async () => {
        const windows = note.replace(/\n/g, "\r\n");
        const popup = await popupOn(windows, windows.slice(0, windows.indexOf("a source")), "a source");
        await popup.type("a source\nand more");
        popup.writeOutside(`Added.\r\n\r\n${windows}`);
        await popup.autosave();
        await popup.autosave();
        expect(popup.embed.dirty).toBe(false);
        expect(popup.disk()).toBe(`Added.\r\n\r\n${windows.replace("a source", "a source\r\n    and more")}`);
    });
});

// Found with a probe in real Obsidian 1.16.2 (2026-12-24): 2.1 seconds, against
// 0.2 for a note with plain line endings.
describe("opening the popup in a note with Windows line endings", () => {
    it("does not wait two seconds first", async () => {
        const windows = note.replace(/\n/g, "\r\n");
        const began = Date.now();
        await popupOn(windows, windows.slice(0, windows.indexOf("a source")), "a source");
        expect(Date.now() - began).toBeLessThan(1000);
    });
});
