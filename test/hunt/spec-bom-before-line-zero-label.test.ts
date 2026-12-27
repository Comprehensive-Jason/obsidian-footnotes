import { describe, expect, it } from "vitest";

import { lintFootnotes } from "../../src/linting/linter";

// Reading view recognizes the first definition after a byte order mark
// (pins.json, spec-bom-before-line-zero-label). Treating the label as a
// reference could move it past the colon or delete it as an orphan (ADR 0002).

// "\ufeff" is the byte order mark
const BOM = "\ufeff";

describe("spec question: a definition label on line 0 behind a byte order mark", () => {
    it("survives a lint", () => {
        const doc = `${BOM}[^1]: def\n\nProse[^1].\n`;
        expect(lintFootnotes(doc, {})).toContain("[^1]: def");
    });

    it("is not treated as an orphaned reference and erased", () => {
        const doc = `${BOM}[^1]: def\n\nProse[^1].\n`;
        expect(lintFootnotes(doc, { removeOrphanedReferences: true })).toContain("[^1]");
    });

    it("control: the same note without the byte order mark lints correctly", () => {
        const doc = "[^1]: def\n\nProse[^1].\n";
        expect(lintFootnotes(doc, { fixPunctuation: false })).toBe("Prose[^1].\n\n[^1]: def\n");
    });

    it("control: a byte order mark in front of PROSE changes nothing", () => {
        // only a construct that has to start at column 0 is affected, so
        // this pins how narrow the question is: the same note with and
        // without the mark lints to the same thing (the punctuation rule
        // moving the reference past the full stop is its ordinary work)
        const plain = "Prose[^1].\n\n[^1]: def\n";
        expect(lintFootnotes(BOM + plain, {})).toBe(BOM + lintFootnotes(plain, {}));
    });
});
