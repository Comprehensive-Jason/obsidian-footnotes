import { clipboardEvent, paste } from "./clipboard";
import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";
import { handleCut, resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";

// spec question: a cut that starts on a footnote's lazy second line and
// runs through the paragraph citing it, pasted straight back: should the
// paste go back into the footnote it came out of?
//
// What it does now: the note holds "[^x]: charlie" with a lazy second
// line "lazy more" (not indented, still part of the footnote's paragraph),
// then "See[^x].". The user selects from the start of "lazy more" down to
// the start of the line after "See[^x]." and cuts: the note keeps
// "[^x]: charlie", and the clipboard carries the footnote's whole text.
// Pasted back at the caret (the line right under "[^x]: charlie"), the
// text is kept out of the footnote, so the carried "[^x]: charlie / lazy
// more" no longer matches the note's "[^x]: charlie" and is added as
// "[^x-2]", with "See[^x-2]." pointing at it and "lazy more" in the note
// twice.
// What a user might expect: the note comes back exactly as it was, since
// the text came out of that very footnote.
// Why it is a question and not a bug: the paste is made outside any
// definition once the selection is gone, and a paste made there that
// would be read as part of the definition above gets a blank line in
// front (asOwnParagraph, ADR 0001: no nested footnotes). That guard does
// its documented job here. Whether the paste back should be judged on the
// note as it read before the cut (where the caret sat inside the
// footnote) is a design choice. (The copy-and-paste-over face of the same
// selection is a bug, pinned in
// bug-paste-over-selection-from-definition-continuation.)
//
// Hunt 2026-10-06, cycle 4, lens round trip. Cluster RT2.
//
// Origin: pre-existing.
//
// Source of truth: the README's Cut and Paste paragraphs (a definition
// the cut leaves in the note "travels as a copy", and a definition the
// destination already has, same text, is reused); asOwnParagraph's own
// comment in src/commands/carry-footnotes-hooks.ts.

const settings = { carryFootnotesOnCopy: true, enableFootnoteSectionHeading: false, footnoteSectionHeading: "# Footnotes", removeEmptySectionHeading: false, lintOnFootnoteCreation: false };
type Pos = { line: number; ch: number };

/** Cuts from..to out of a note holding `lines`; returns the note, the clipboard text, and the caret after the cut. */
function cut(lines: string[], from: Pos, to: Pos) {
    const doc = fakeEditor(lines, { wholeDoc: true, edits: true, cursor: from, selection: { anchor: from, head: to } });
    const event = clipboardEvent();
    handleCut(fakePlugin(settings, doc), event as never);
    return { lines: doc.lines.slice(), clip: event.written["text/plain"], caret: doc.cursor };
}

beforeEach(() => {
    resetNotices();
    resetCarryRegister();
});

// Answered (Jason's rulings 2026-10-07: ADR 0003, rule 2, a cut pasted
// back is an undo; built in stage 4 of the result gate design,
// 2026-10-08). A paste of the last cut's text into the note the cut left,
// at the caret it left, writes the note before the cut back exactly, names
// and blank lines included, so the paste back below gives the note back.
// The test was it.fails until then; what it did before is described above.
describe("spec question: cut from a footnote's lazy second line through the paragraph citing it, then paste back", () => {
    it("the paste back gives the note back", () => {
        const lazy = ["Intro.", "", "[^x]: charlie", "lazy more", "", "See[^x].", "", "End."];
        const c = cut(lazy, { line: 3, ch: 0 }, { line: 6, ch: 0 });
        const back = paste(c.lines, c.caret, c.clip);
        // Before the paste back (stage 4, 2026-10-08): the note reads "[^x]: charlie", "[^x-2]: charlie", "lazy
        // more", "", "lazy more", "", "See[^x-2].", "", "End.".
        expect(back.lines).toEqual(lazy);
    });
});
