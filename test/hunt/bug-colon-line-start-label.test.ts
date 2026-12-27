import { BlockSyntaxNotice } from "../helpers/toasts";
import { beforeEach, describe, expect, it } from "vitest";

import { messages, resetNotices } from "../helpers/notices";
import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { insertAutonumFootnote, insertNamedFootnote } from "../../src/commands/insert-or-navigate-footnotes";

// BUG (wrong output): a press at the start of a line that begins with ":"
// writes a definition label instead of a reference.
//
// What the user would see: a line starts with a colon, such as an emoji
// shortcode ":smile: done". With the caret at column 0 there is no word
// to land after, so the press writes there, and "[^x]" followed by ":"
// is a definition's label (its "[^x]:" head), not a reference. With the
// named key, the "[^]" placeholder is written, and once the user types a
// name the line becomes the definition "[^x]: smile: done", with no
// reference anywhere. Under a paragraph, the numbered key writes
// "[^1]: smile: done" as a lazy line (a line Obsidian folds into the
// paragraph above, so its "[^1]" reads as a reference); the next lint's
// Fix lazy definitions rule, on by default, then turns it into a second
// "[^1]:" definition, and the footnote has no reference left.
//
// Hunt 2026-10-05, round 1, lens refusals. Cluster RF6.
//
// Source of truth: sheet 14 (a label directly under a line of prose is
// lazy, and live to Obsidian as a reference); the promise that a press
// makes a footnote, which is a reference with its definition.
//
// Cause: the check that a new footnote is born live looks at the
// reference the press writes, but an empty "[^]" placeholder is no label
// yet, and a lazy "[^1]:" line counts as live. Neither check sees that
// the ":" already on the line turns the reference into a label.
//
// The refusal the numbered key gives after a blank line, with the
// protected-text toast, is pinned on its own as a wording question
// (spec-colon-line-start-notice).

const Settings = {
    insertAtEndOfWord: true,
    enablePopupEditor: false,
    enableFootnotePrefix: false,
    enableFootnoteSectionHeading: false,
    footnoteSectionHeading: "",
    enableRemoveBlankLastLines: true,
    lintOnFootnoteCreation: false,
};

beforeEach(resetNotices);

describe("a press at column 0 in front of a line-initial colon", () => {
    it("refuses the named placeholder before a colon", async () => {
        const lines = [":smile: done"];
        const doc = fakeEditor([...lines], { cursor: { line: 0, ch: 0 }, edits: true, wholeDoc: true, words: true });
        await insertNamedFootnote(fakePlugin(Settings, doc));
        expect(doc.lines).toEqual(lines);
        // Characterization: a press that lands a live reference would be fine too.
        expect(messages()).toEqual([BlockSyntaxNotice]);
    });

    it("refuses a numbered reference before a colon under a paragraph", async () => {
        const lines = ["para", ":smile: done"];
        const doc = fakeEditor([...lines], { cursor: { line: 1, ch: 0 }, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(fakePlugin(Settings, doc));
        expect(doc.lines).toEqual(lines);
        // Characterization: a press that lands a live reference would be fine too.
        expect(messages()).toEqual([BlockSyntaxNotice]);
    });
});
