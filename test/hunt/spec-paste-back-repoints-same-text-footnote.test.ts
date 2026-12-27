import { clipboardEvent, paste } from "./clipboard";
import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";
import { handleCut, resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";

// spec question: two footnotes with the same text ("Ibid."): when the
// paragraph citing the second is cut and pasted straight back, should it
// get its own footnote back, or share the first one's?
//
// What it does now: the note reads "First[^a].", "Second[^b].",
// "[^a]: Ibid.", "[^b]: Ibid.". Cutting the line "Second[^b]." takes
// "[^b]: Ibid." out with it (nothing else cites it). Pasting straight
// back at the caret finds "[^a]: Ibid." already in the note with the same
// text and reuses it: the paragraph comes back as "Second[^a]." and
// "[^b]: Ibid." is gone.
// What a user might expect: the note comes back exactly as it was, two
// footnotes, since a cut and a paste back is an undo by hand.
// Why it is a question and not a bug: the README permits it: "A
// definition the destination already has (same text, whatever its name)
// is reused". The reader sees the same footnote text either way. An
// "Ibid." footnote's meaning depends on where it sits, though, so whether
// look-alike short footnotes should be merged on paste is Jason's call.
//
// Hunt 2026-10-06, cycle 4, lens round trip. Cluster RT3.
//
// Origin: pre-existing.
//
// Source of truth: the README's Paste paragraph (quoted above).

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
describe("spec question: cut and paste back a paragraph citing one of two same-text footnotes", () => {
    it("the paste back gives the note back, [^b] and all", () => {
        const ibid = ["First[^a].", "", "Second[^b].", "", "[^a]: Ibid.", "", "[^b]: Ibid."];
        const c = cut(ibid, { line: 2, ch: 0 }, { line: 3, ch: 0 });
        const back = paste(c.lines, c.caret, c.clip);
        // Before the paste back (stage 4, 2026-10-08): the note reads "First[^a].", "", "Second[^a].", "", "[^a]: Ibid.".
        expect(back.lines).toEqual(ibid);
    });
});
