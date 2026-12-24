// BUG (data loss): Paste inline footnote waits for the clipboard, and writes
// by what it worked out before the wait.
//
// What the user sees, with several carets: when another note opens in the tab
// during the wait, the footnotes land in that note, in the middle of its words
// or its code, or the press fails with an error on a shorter note. Text that
// arrives earlier in the same note (a sync, a plugin, fast typing) shifts the
// footnotes into the middle of words. With one caret, the footnote lands at
// the top of the note that opened.
//
// Cause: the wait is short but real, and nothing looked at the tab again
// after it except for Reading view. Obsidian keeps one editor for a tab and
// swaps the text in it, so the editor held another note by then.
//
// Now the press remembers the note and its text before the wait, and writes
// nothing when either is different after it. A notice says so.
//
// Source of the expected values: ADR 0003 (an edit changes only what was
// asked), and the dialogs, which do the same (pin
// bug-dialog-writes-to-the-next-note).
//
// Severity: high, though rare. Review of 2026-12-24, found by two reviewers,
// seen in real Obsidian.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor, MarkdownView, TFile } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { pasteInlineFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { codeMirrorEditor } from "../helpers/codemirror-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";

/** A tab whose one editor can be given another text, as Obsidian does (same double as bug-dialog-writes-to-the-next-note). */
function tabOn(text: string, carets: number[]) {
    const at = (offsets: number[]) => offsets.map((o) => ({ anchor: o, head: o }));
    let shown = codeMirrorEditor(text, at(carets));
    const editor = new Proxy({ scrollIntoView() {} }, { get: (target, key): unknown => Reflect.get(key in target ? target : shown.editor, key) }) as unknown as Editor;
    const fileAt = (path: string) => Object.assign(Object.create(TFile.prototype) as TFile, { path });
    const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, { editor });
    view.file = fileAt("start.md");
    return {
        view,
        text: () => shown.text(),
        show(path: string, note: string) {
            shown = codeMirrorEditor(note, at([0]));
            view.file = fileAt(path);
        },
        typeAt(offset: number, text: string) {
            shown.editor.transaction({ changes: [{ from: shown.editor.offsetToPos(offset), text }] });
        },
    };
}

async function pressPaste(tab: ReturnType<typeof tabOn>, whileReading: () => void) {
    vi.stubGlobal("navigator", {
        clipboard: {
            readText: () => {
                whileReading();
                return Promise.resolve("Smith 2020");
            },
        },
    });
    const plugin: FootnotePlugin = fakePlugin({ enablePopupEditor: false });
    Object.assign(plugin.app, { workspace: { getActiveViewOfType: () => tab.view, getLeavesOfType: () => [] } });
    await pasteInlineFootnote(plugin);
}

beforeEach(() => {
    resetNotices();
    vi.stubGlobal("window", globalThis);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const CHANGED_MANY = "No footnotes were created: the note changed while the clipboard was read. Try again.";
const CHANGED_ONE = "No footnote was created: the note changed while the clipboard was read. Try again.";
const NOTE = "Alpha one.\nBravo two.";
const CARETS = [9, 20]; // after "one" and after "two"

describe("Paste inline footnote with two carets, while the clipboard is being read", () => {
    it("control: nothing changes, and the footnote lands at both carets", async () => {
        const tab = tabOn(NOTE, CARETS);
        await pressPaste(tab, () => {});
        expect(tab.text()).toBe("Alpha one^[Smith 2020].\nBravo two^[Smith 2020].");
    });

    it("another note opens in the tab: that note is left alone", async () => {
        const next = "Meeting notes for Monday.\nBuy oysters and rope.";
        const tab = tabOn(NOTE, CARETS);
        await pressPaste(tab, () => { tab.show("next.md", next); });
        expect(tab.text()).toBe(next);
    });

    it("another note opens in the tab with code at the old positions: its code is left alone", async () => {
        const next = "```js\nconst total = 1;\n```";
        const tab = tabOn("One two.\nThree four five.", [7, 24]);
        await pressPaste(tab, () => { tab.show("next.md", next); });
        expect(tab.text()).toBe(next);
    });

    it("another, shorter note opens in the tab: the press does not throw", async () => {
        const tab = tabOn(NOTE, CARETS);
        await expect(pressPaste(tab, () => { tab.show("next.md", "Hi"); })).resolves.toBeUndefined();
        expect(tab.text()).toBe("Hi");
    });

    it("text lands earlier on the line: no footnote splits a word", async () => {
        const tab = tabOn(NOTE, CARETS);
        await pressPaste(tab, () => { tab.typeAt(0, "Dear "); });
        expect(tab.text()).toBe("Dear Alpha one.\nBravo two.");
        expect(messages()).toEqual([CHANGED_MANY]);
    });

    it("the text becomes code: nothing goes into the code", async () => {
        const tab = tabOn("One two", [3, 7]);
        await pressPaste(tab, () => { tab.typeAt(7, "`"); tab.typeAt(0, "`"); });
        expect(tab.text()).toBe("`One two`");
    });
});

describe("Paste inline footnote with one caret, while the clipboard is being read", () => {
    it("control: nothing changes, and the footnote lands at the caret", async () => {
        const tab = tabOn(NOTE, [9]);
        await pressPaste(tab, () => {});
        expect(tab.text()).toBe("Alpha one^[Smith 2020].\nBravo two.");
    });

    it("another note opens in the tab: that note is left alone", async () => {
        const next = "Meeting notes for Monday.\nBuy oysters and rope.";
        const tab = tabOn(NOTE, [9]);
        await pressPaste(tab, () => { tab.show("next.md", next); });
        expect(tab.text()).toBe(next);
        expect(messages()).toEqual([CHANGED_ONE]);
    });

    // review of the fix, 2026-12-24
    it("the other pane on the same note is clicked: nothing is written at its caret", async () => {
        const tab = tabOn(NOTE, [9]);
        const other = tabOn(NOTE, [20]);
        other.view.file = tab.view.file;
        const pressed = tab.view;
        await pressPaste(tab, () => { tab.view = other.view; });
        expect(pressed.editor.getValue()).toBe(NOTE);
        expect(other.text()).toBe(NOTE);
        expect(messages()).toEqual([CHANGED_ONE]);
    });
});
