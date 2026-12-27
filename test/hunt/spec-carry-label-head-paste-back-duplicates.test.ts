import { cut, paste } from "./clipboard";
import { beforeEach, describe, expect, it } from "vitest";

import { resetNotices } from "../helpers/notices";
import { resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";

// spec question: when a cut ends one character into a definition's label
// (or starts inside one), should a paste straight back reuse the
// definition it repairs, rather than add a second copy?
//
// What it does now: the note is a table whose last row cites [^109], with
// "[^109]: under table" right under the table. Selecting the whole table
// and the "[" of the label, then cutting, leaves "^109]: under table":
// the label is broken, so the cut cannot take the definition out whole,
// keeps the rest of its line, and carries a copy on the clipboard.
// Pasting straight back at the caret puts the "[" back, which repairs
// the label, and also appends the carried copy: the note ends with
// "[^109]: under table" twice.
// What a user might expect: a cut and a paste back at the same place
// gives the note back, with one definition.
// Why it is a question and not a bug: the selection cuts through a label,
// so neither the cut nor the paste can keep the definition whole on its
// own, and no promise covers a selection that ends inside a label. The
// paste could plan against the note as it reads once the pasted text has
// landed (where the label is whole again and its text matches), or the
// cut could refuse to carry a definition whose label it cuts through.
// Which way to go is Jason's call.
//
// Hunt 2026-10-06, cycle 3, lens mix (interactions). Cluster M4.
//
// Origin: pre-existing.
//
// Source of truth: the README's Cut and Paste paragraphs (a definition
// left in the note "travels as a copy"; a definition the destination
// already has, same text, is reused), and planCut's docstring in
// src/commands/carry-footnotes.ts.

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
describe("spec question: a cut ending one character into a label, pasted back", () => {
    // the selection: a whole table and the "[" of the label under it, so
    // the definition is carried (the selection does not hold its whole
    // label) but its line cannot leave the note whole
    const note = ["| a | b |", "| --- | --- |", "| c[^109] | d |", "[^109]: under table"];
    const from = { line: 0, ch: 0 };
    const to = { line: 3, ch: 1 };

    it("cut then paste back at the caret gives the note back, with one definition", () => {
        const after = cut(note, from, to);
        const back = paste(after.lines, after.caret, after.clip);
        // Before the paste back (stage 4, 2026-10-08): the note ends with "[^109]: under table" twice.
        expect(back.lines.filter((line) => line.startsWith("[^109]:")).length).toBe(1);
    });
});
