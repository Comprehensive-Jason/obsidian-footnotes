import { describe, expect, it } from "vitest";

import { countEmptyFootnoteReferences } from "../src/linting/lint-alerts";

// QOL sweep (2026-08-07): the lint paths alert on abandoned empty "[^]"
// references - every rule is blind to them (the reference regexes require a
// name) and Obsidian won't render them, so without the alert they linger
// in the note forever.

describe("countEmptyFootnoteReferences", () => {
    it("counts every [^] occurrence, including several on one line", () => {
        expect(countEmptyFootnoteReferences("a [^] b [^] c\nd [^] e")).toBe(3);
    });

    it("returns 0 for a note without empty references", () => {
        expect(countEmptyFootnoteReferences("a [^1] b\n\n[^1]: one")).toBe(0);
    });

    it("ignores [^] inside code fences and inline code (#41 semantics)", () => {
        const markdown = "```\n[^]\n```\nand `x [^] y` in code";
        expect(countEmptyFootnoteReferences(markdown)).toBe(0);
        // a live one beside the fence still counts
        expect(countEmptyFootnoteReferences("```\n[^]\n```\nlive [^] here")).toBe(1);
    });

    it("ignores [^] inside frontmatter", () => {
        expect(countEmptyFootnoteReferences("---\ntitle: \"[^]\"\n---\ntext")).toBe(0);
    });

    it("handles CRLF notes", () => {
        expect(countEmptyFootnoteReferences("a [^] b\r\nc [^] d")).toBe(2);
    });

    it("counts the bare-prefix placeholder when a prefix is given", () => {
        // "[^3.]" is the prefix-era twin of "[^]": a footnote the user
        // started and never named (requested 2026-08-07)
        expect(countEmptyFootnoteReferences("a [^3.] b [^] c", "3.")).toBe(2);
    });

    it("without a prefix, a bare-prefix reference is just a named footnote", () => {
        expect(countEmptyFootnoteReferences("a [^3.] b")).toBe(0);
    });

    it("a NAMED prefixed footnote is not a placeholder", () => {
        expect(countEmptyFootnoteReferences("a [^3.note] b", "3.")).toBe(0);
    });

    it("bare-prefix placeholders inside code don't count either", () => {
        expect(countEmptyFootnoteReferences("use `x [^3.] y` here", "3.")).toBe(0);
    });
});
