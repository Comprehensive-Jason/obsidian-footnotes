import { beforeEach, describe, expect, it } from "vitest";

import { insertAutonumFootnote, insertInlineFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { startOfWordOffset } from "../../src/editor/cursor-motion";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";

// BUG (data loss): turning a selection that starts at the full stop after a
// rare letter into a footnote breaks the letter in two.
//
// What the user sees: in "See 𠮷. More", with ". More" selected, the letter
// "𠮷" becomes two broken characters, one left in the text and one in the
// footnote.
//
// Cause: a selection that starts at a word's final dot grows back over the
// word. The step back from the dot was always one place, and a letter like
// "𠮷" (a rare Chinese or Japanese character, or an old script such as
// Gothic) takes two places in the text, so the footnote began in the middle
// of it.
//
// Source of the expected values: the same selection after "吉", the everyday
// form of the same character, which takes one place. The two must read alike.
//
// Severity: medium (rare letters, but the letter is lost). Review of
// 2026-12-24, seen in real Obsidian.

beforeEach(resetNotices);

async function press(command: typeof insertAutonumFootnote, text: string, from: number): Promise<string> {
    const anchor = { line: 0, ch: from };
    const head = { line: 0, ch: text.length };
    const doc = fakeEditor([text], { selection: { anchor, head }, cursor: head, wholeDoc: true, edits: true, words: true });
    await command(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc));
    return doc.getValue();
}

describe.each([
    ["the control, one place in the text", "吉"],
    ["a rare character", "𠮷"],
    ["a word ending in one", "大𠮷"],
    ["a Gothic letter", "𐌰"],
])("bug: a selection from the full stop after %s", (_name, word) => {
    const text = `See ${word}. More`;

    it("numbered", async () => {
        expect(await press(insertAutonumFootnote, text, text.indexOf("."))).toBe(`See[^1]\n\n[^1]: ${word}. More`);
    });

    it("inline", async () => {
        expect(await press(insertInlineFootnote, text, text.indexOf("."))).toBe(`See^[${word}. More]`);
    });

    it("the start of the selection lands at the start of the word", () => {
        expect(startOfWordOffset(text, text.indexOf("."))).toBe(4);
    });
});
