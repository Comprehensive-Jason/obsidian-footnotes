import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeEditor, FakeEditor } from "./helpers/fake-editor";
import { fakePlugin } from "./helpers/fake-plugin";
import { messages, resetNotices } from "./helpers/notices";

import { pasteInlineFootnote } from "../src/commands/insert-or-navigate-footnotes";

/** Presses "Paste as inline footnote" at `ch` on the one-line note `line`, with `clipboard` on the clipboard. */
async function pasteInto(line: string, ch: number, clipboard: string): Promise<FakeEditor> {
    vi.stubGlobal("navigator", { clipboard: { readText: () => Promise.resolve(clipboard) } });
    const doc = fakeEditor([line], { cursor: { line: 0, ch }, edits: true, wholeDoc: true });
    await pasteInlineFootnote(fakePlugin({}, doc));
    return doc;
}

// a toast another test file's press left behind must not count here
beforeEach(resetNotices);

afterEach(() => {
    vi.unstubAllGlobals();
    resetNotices();
});

// Bug (QOL sweep, 2026-08-07): the paste-inline-footnote command skipped the
// inside-an-inline-footnote guard the other insert commands share, so pasting
// with the caret inside "^[...]" nested a second "^[...]" into it - ending
// the outer footnote early and corrupting it ("^[in ^[clip]line]"). The
// press must hop the caret past the closing bracket instead, exactly like
// insertInlineFootnote's second press.
describe("pasteInlineFootnote inside an inline footnote", () => {
    it("hops out instead of nesting the clipboard into it", async () => {
        const line = "text ^[an inline footnote] more";
        const doc = await pasteInto(line, 10, "clip");
        expect(doc.lines).toEqual([line]);
        expect(doc.cursor).toEqual({ line: 0, ch: line.indexOf("]") + 1 });
    });

    it("still pastes normally when the caret is outside", async () => {
        const doc = await pasteInto("plain text", 5, "clip");
        expect(doc.lines).toEqual(["plain^[clip] text"]);
    });
});

// Jason's report (2026-10-03, 0.3.0-beta.2): with a web address on the
// clipboard, "Paste as inline footnote" refused with the toast "footnotes
// can't go inside code, math, or other protected text" and wrote nothing.
//
// What Obsidian does: its own parser reads
// "Some text^[https://curriculum.buildingasecondbrain.com/] after." as one
// live inline footnote whose closing bracket is the one after the address
// (probed through app.metadataCache.computeMetadataAsync on 2026-10-03:
// an inline footnote from column 11 to 55). The inline footnote's brackets
// are matched before the address inside it is read.
//
// Why the plugin refused: before checking that the new "^[...]" survives,
// it blots out every bare web address as text no footnote can live in, and
// its address reader runs until a space or "<", so it swallowed the
// closing "]" too and the footnote looked broken. A reference glued to the
// end of an address ("https://example.com/[^1]") really is swallowed by the
// address in Obsidian, so the fix belongs in the order brackets and
// addresses are read, not in what an address may hold (the 2026-10-03
// probe confirmed that case too).
//
// Fixed in step 2 of the runtime swap (2026-10-03): the masked twin the
// check reads now comes from the note reading, Obsidian's own parser
// rebuilt, which matches the inline footnote's brackets first and reads
// the address inside them.
describe("Paste as inline footnote with a web address on the clipboard", () => {
    it.each([
        ["wraps the address in an inline footnote", "https://curriculum.buildingasecondbrain.com/"],
        ["wraps words followed by an address", "see https://example.com/page"],
    ])("%s", async (_title, clipboard) => {
        const doc = await pasteInto("Some text after.", 9, clipboard);
        expect(doc.lines).toEqual([`Some text^[${clipboard}] after.`]);
        expect(messages()).toEqual([]);
    });
});
