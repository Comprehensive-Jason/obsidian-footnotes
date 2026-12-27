import { describe, expect, it } from "vitest";

import { computeNextFootnoteNumber } from "../../src/parsing/footnote-grammar";
import { applyFootnotePrefix } from "../../src/linting/rules/apply-footnote-prefix";
import { footnoteAfterPunctuation } from "../../src/linting/rules/footnote-after-punctuation";
import { reindexFootnotes } from "../../src/linting/rules/re-index-footnotes";

// Scenario: unambiguous four-space-indented CommonMark code blocks at document
// start are treated as live footnote syntax and rewritten by lint transforms.
// Hunt: 2026-08-10. Lens: contexts.
// Standalone indented code reserves no numbers. The scanner also has to
// recognize indented lines that continue a footnote definition.

describe("fixed 2026-08-10: standalone indented code is protected", () => {
    it("autonumbering ignores standalone indented code", () => {
        expect(computeNextFootnoteNumber("    code[^90]\nreal[^2]")).toBe(3);
    });

    it("reindex leaves indented code untouched", () => {
        const input = "    sample[^9]\nreal[^2]\n\n[^2]: real";
        const expected = "    sample[^9]\nreal[^1]\n\n[^1]: real";
        expect(reindexFootnotes(input)).toBe(expected);
    });

    it("punctuation leaves indented code untouched", () => {
        const input = "    code[^9].\nreal[^1].";
        const expected = "    code[^9].\nreal.[^1]";
        expect(footnoteAfterPunctuation(input)).toBe(expected);
    });

    it("apply-prefix leaves indented code untouched", () => {
        const input = "    code[^9]\nreal[^1]\n\n[^1]: real";
        const expected = "    code[^9]\nreal[^2.1]\n\n[^2.1]: real";
        expect(applyFootnotePrefix(input, "2.")).toBe(expected);
    });
});
