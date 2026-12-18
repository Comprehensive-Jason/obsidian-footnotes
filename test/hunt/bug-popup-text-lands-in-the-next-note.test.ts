import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownView, TFile } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { openFootnotePopup, settleFootnotePopupWithFeedback, toggleCloseFootnotePopup } from "../../src/commands/footnote-popup";
import { codeMirrorEditor } from "../helpers/codemirror-editor";

// BUG (data loss): going to another note with the footnote popup open
// replaces that note's footnote of the same name with the popup's text.
//
// Note one has "[^1]" with the popup open on it, and note two has a "[^1]" of
// its own. Ctrl+O and Enter open note two in the same tab. Obsidian keeps one
// editor for a tab and swaps the text in it, and the popup, closing, wrote its
// text through that editor: note two's definition was overwritten, with
// nothing said. Going back with the hotkey and following an obsidian:// link
// did the same; a click in the file list did not, because the popup closes
// before the note changes.
//
// Found 2026-12-18 in real Obsidian 1.15.1 (live check "going to another note
// with the popup open leaves that note's footnotes alone").
//
// Fix: when the tab shows another note by then, Obsidian's own embed, which
// knows its file, writes the text. The tab and the embed here are stand-ins
// with the parts the popup uses (obsidian-internals.ts lists them).

const one = "One[^1].\n\n[^1]: ";
const two = "Two[^1].\n\n[^1]: the second note's own text";

function fakeEl(): Record<string, unknown> {
    const el: Record<string, unknown> = { offsetHeight: 0, style: {}, createDiv: () => fakeEl(), querySelector: () => null, contains: () => false };
    for (const name of ["setCssProps", "addClass", "removeClass", "remove", "empty"]) el[name] = () => {};
    return el;
}

/** Note one in a tab with the popup open on its "[^1]". */
async function popupOnNoteOne() {
    const disk: Record<string, string> = { "one.md": one, "two.md": two };
    let shown = codeMirrorEditor(one, [{ anchor: 7, head: 7 }]);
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
    const embed = {
        popupText: "",
        dirty: false,
        saving: false,
        data: "",
        before: one,
        text: "",
        after: "",
        load() {},
        unload() {},
        showEditor() {},
        loadFile: () => Promise.resolve(),
        editMode: { editor: { focus() {}, setCursor() {}, getValue: () => embed.popupText, lastLine: () => 0, getLine: () => embed.popupText } },
        save: (text: string, write: boolean) => {
            embed.data = embed.before + text + embed.after;
            if (write) {
                disk["one.md"] = embed.data;
                embed.dirty = false;
            }
            return Promise.resolve();
        },
    };
    const app = {
        workspace: { getActiveViewOfType: () => view, on: () => ({}), offref() {}, getLeavesOfType: () => [] },
        keymap: { pushScope() {}, popScope() {} },
        scope: {},
        vault: { cachedRead: () => Promise.resolve(shown.text()) },
        metadataCache: { on: () => ({}), offref() {} },
        embedRegistry: { embedByExtension: { md: () => embed } },
    };
    const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {
        app,
        editor,
        data: one,
        containerEl: { ownerDocument, contains: () => false },
        save: () => Promise.resolve(),
        getMode: () => "source",
    });
    const fileAt = (path: string) => Object.assign(Object.create(TFile.prototype) as TFile, { path });
    view.file = fileAt("one.md");
    await openFootnotePopup({ app, settings: { enablePopupEditor: true } } as unknown as FootnotePlugin, "1", () => {
        throw new Error("the popup fell back to the jump");
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    return {
        disk,
        text: () => shown.text(),
        type(text: string) {
            embed.popupText = text;
            embed.dirty = true;
        },
        /** Note two takes the tab, as Obsidian does it: the file first, then the text in the same editor. */
        goToNoteTwo() {
            view.file = fileAt("two.md");
            shown = codeMirrorEditor(two, [{ anchor: 0, head: 0 }]);
        },
    };
}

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
afterEach(() => {
    vi.unstubAllGlobals();
});

describe("the popup's text when its tab goes to another note", () => {
    it("is saved in its own note, and the other note's footnote stays", async () => {
        const tab = await popupOnNoteOne();
        tab.type("typed in the popup");
        tab.goToNoteTwo();
        expect(toggleCloseFootnotePopup()).toBe(true);
        await settleFootnotePopupWithFeedback();
        // Before the fix: "Two[^1].\n\n[^1]: typed in the popup".
        expect(tab.text()).toBe(two);
        expect(tab.disk).toEqual({ "one.md": `${one}typed in the popup`, "two.md": two });
    });

    it("still goes in through the editor while the tab shows its note (characterization)", async () => {
        const tab = await popupOnNoteOne();
        tab.type("typed in the popup");
        expect(toggleCloseFootnotePopup()).toBe(true);
        await settleFootnotePopupWithFeedback();
        expect(tab.text()).toBe(`${one}typed in the popup`);
    });
});
