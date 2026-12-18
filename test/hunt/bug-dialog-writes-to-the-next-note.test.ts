import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor, MarkdownView, TFile } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { insertNamedFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { renameFootnote } from "../../src/commands/rename-footnote";
import { SelectionChangedNotice } from "../../src/commands/selection-footnote";
import { codeMirrorEditor } from "../helpers/codemirror-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { Modal } from "../mocks/obsidian";

// BUG (wrong note edited): Rename footnote and Name the footnote write to
// whatever note their tab shows when the dialog is submitted.
//
// Obsidian keeps one editor for a tab and swaps the text in it. The dialogs
// keep that editor. A link from another app can open a second note in the
// tab while the dialog is up, and so can a note deleted on disk, which sends
// the tab back to the note before it. Enter then renamed the footnote of the
// same name in that second note, or turned the same words there into a
// footnote, and the note the user started in was left as it was.
//
// Suspected by three reviewers from the code; seen in real Obsidian 1.15.1 on
// 2026-12-18 with an obsidian:// link (live checks "a link that opens another
// note while the dialog is open ..." and its name dialog twin).
//
// Fix: each dialog remembers the note's file and writes nothing when the tab
// no longer shows it. It compares the file object, which Obsidian keeps when a
// note is moved or renamed, so that still works.

/** A tab on one note: one editor whose text can be swapped for another note's, as Obsidian does. */
function tabOn(text: string, range: { anchor: number; head: number }) {
    let shown = codeMirrorEditor(text, [range]);
    // nothing is on screen here, so a request to scroll does nothing
    const editor = new Proxy({ scrollIntoView() {} }, { get: (target, key): unknown => Reflect.get(key in target ? target : shown.editor, key) }) as unknown as Editor;
    const fileAt = (path: string) => Object.assign(Object.create(TFile.prototype) as TFile, { path });
    const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, { editor });
    view.file = fileAt("start.md");
    return {
        view,
        text: () => shown.text(),
        /** Another note takes the tab, or none does (`path` null), as when the tab is closed. */
        show(path: string | null, note: string) {
            shown = codeMirrorEditor(note, [{ anchor: 0, head: 0 }]);
            view.file = path === null ? null : fileAt(path);
        },
    };
}

/** Runs a command that opens a dialog; the answer types `value` into it and submits it, and says whether it closed. */
async function openDialog(command: (plugin: FootnotePlugin) => Promise<void>, view: MarkdownView) {
    const opened: { value: string; submit(): void }[] = [];
    vi.spyOn(Modal.prototype, "open").mockImplementation(function (this: { value: string; submit(): void }) {
        opened.push(this);
    });
    const plugin = fakePlugin();
    Object.assign(plugin.app, { workspace: { getActiveViewOfType: () => view, getLeavesOfType: () => [] } });
    await command(plugin);
    expect(opened).toHaveLength(1);
    const modal = opened[0];
    return (value: string) => {
        let closed = false;
        Object.assign(modal, { close: () => (closed = true), showProblem: () => {} });
        modal.value = value;
        modal.submit();
        return closed;
    };
}

beforeEach(() => {
    resetNotices();
    vi.stubGlobal("window", globalThis);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("Rename footnote when its tab no longer shows the note", () => {
    const start = "One[^alpha].\n\n[^alpha]: the first note's";
    const other = "Two[^alpha].\n\n[^alpha]: the second note's";
    const ClosedNotice = "Nothing was renamed: the note was closed while the dialog was open.";
    const inReference = { anchor: 7, head: 7 };

    it("changes nothing in another note, says so, and closes", async () => {
        const tab = tabOn(start, inReference);
        const submit = await openDialog(renameFootnote, tab.view);
        tab.show("other.md", other);
        // Before the fix: the other note reads "Two[^beta]." and the toast
        // counts 2 places.
        expect(submit("beta")).toBe(true);
        expect(tab.text()).toBe(other);
        expect(messages()).toEqual([ClosedNotice]);
    });

    it("says so when the tab was closed", async () => {
        const tab = tabOn(start, inReference);
        const submit = await openDialog(renameFootnote, tab.view);
        tab.show(null, "");
        // Before the fix: the dialog closed without a word.
        expect(submit("beta")).toBe(true);
        expect(messages()).toEqual([ClosedNotice]);
    });

    it("also refuses a new note that took the old one's path", async () => {
        const tab = tabOn(start, inReference);
        const submit = await openDialog(renameFootnote, tab.view);
        tab.show("start.md", other);
        submit("beta");
        expect(tab.text()).toBe(other);
    });

    it("still renames when the note itself was moved (characterization)", async () => {
        const tab = tabOn(start, inReference);
        const submit = await openDialog(renameFootnote, tab.view);
        Object.assign(tab.view.file ?? {}, { path: "folder/moved.md" });
        submit("beta");
        expect(tab.text()).toBe(start.replaceAll("alpha", "beta"));
    });
});

describe("Name the footnote when its tab no longer shows the note", () => {
    const start = "Same first words here.\n\nThe first note.";
    const other = "Same first words here.\n\nThe second note.";
    const firstWords = { anchor: 5, head: 16 };

    it("changes nothing in another note that holds the same words", async () => {
        const tab = tabOn(start, firstWords);
        const submit = await openDialog(insertNamedFootnote, tab.view);
        tab.show("other.md", other);
        // Before the fix: "Same[^beta] here." in the other note.
        expect(submit("beta")).toBe(true);
        expect(tab.text()).toBe(other);
        expect(messages()).toEqual([SelectionChangedNotice]);
    });

    it("still creates the footnote when the note itself was moved (characterization)", async () => {
        const tab = tabOn(start, firstWords);
        const submit = await openDialog(insertNamedFootnote, tab.view);
        Object.assign(tab.view.file ?? {}, { path: "folder/moved.md" });
        submit("beta");
        expect(tab.text()).toContain("[^beta]: first words");
    });
});
