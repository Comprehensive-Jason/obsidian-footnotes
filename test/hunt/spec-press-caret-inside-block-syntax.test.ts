import { beforeEach, describe, expect, it } from "vitest";

import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { noticed, resetNotices } from "../helpers/notices";
import { BlockSyntaxNotice } from "../helpers/toasts";

// Ruled (Jason, 2026-10-03): a press never writes into block syntax. With
// the caret in front of or inside a list marker (between an ordered
// marker's digit and its "." or ")" too), in front of or between a
// heading's "#" marks, inside a task box "[ ]" or "[x]", or anywhere on a
// thematic break ("---", "***", "___"), the press refuses with its own
// notice (BlockSyntaxNotice: "a footnote here would break the line's
// formatting"), the same rule that now covers the quote marker and the
// setext underline of rulings 4 and 5 (2026-09-20, commit f098798).
// test/press-guards-quote-and-underline.test.ts covers the other markers.
//
// What the press did before the ruling: it wrote the reference where the
// caret was, even with Insert at end of word on, and the construct
// dissolved. "[^1]- item" is a paragraph, not a bullet. "[^1]# Heading"
// and "#[^1]# Heading" are not headings. "> [^1]- quoted item" drops the
// bullet out of its quoted list, and "[^1]- > quoted in a list item"
// loses both the item and the quote.
//
// Hunt 2026-10-02, round 3, lenses press and reg. Cluster R7.
//
// Source of truth: the ruling, and CommonMark: a list marker or heading
// marker only counts at the start of its line, so text written in front
// of it, or between its characters, ends the construct.

// The settings of the reg lens: insert at end of word on, everything else
// that could move text afterwards off.
const settings = {
    insertAtEndOfWord: true,
    enablePopupEditor: false,
    enableFootnotePrefix: false,
    enableFootnoteSectionHeading: false,
    footnoteSectionHeading: "",
    enableRemoveBlankLastLines: false,
    lintOnFootnoteCreation: false,
};

describe("block syntax in a nested list and a thematic break", () => {
    beforeEach(resetNotices);

    for (const [lines, line, ch] of [
        [["- > quoted in a list item"], 0, 0],
        [["Prose.", "", "---", "", "More prose."], 2, 1],
    ] as [string[], number, number][]) {
        it(`refuses with the caret at ch ${ch} of ${JSON.stringify(lines[line])}`, async () => {
            const doc = fakeEditor([...lines], { cursor: { line, ch }, edits: true, wholeDoc: true, words: true });
            await insertAutonumFootnote(fakePlugin(settings, doc));
            expect(doc.lines).toEqual(lines);
            expect(noticed(BlockSyntaxNotice)).toBe(true);
        });
    }
});
