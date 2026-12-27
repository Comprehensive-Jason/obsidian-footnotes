import { describe, expect, it } from "vitest";

import { reindexFootnotes } from "../../src/linting/rules/re-index-footnotes";
import { removeOrphanedFootnoteDefinitions } from "../../src/linting/rules/remove-orphaned-definitions";
import { moveFootnoteDefinitionsToBottom } from "../../src/linting/rules/move-footnotes-to-the-bottom";
import { lintFootnotes } from "../../src/linting/linter";
import { readNote } from "../../src/parsing/note-reading";

// Leave a blank after the definition so the divider cannot turn it into a heading.
// Cutting it must keep the divider away from line zero, where a second divider
// would hide the reference in frontmatter (hunt 2026-08-09).

describe("a cut at the start of the note keeps a divider out of frontmatter", () => {
    it("move-to-bottom does not turn live prose into a frontmatter block", () => {
        const doc = "[^1]: def\n\n---\ntext[^1]\n---\nmore";
        const out = moveFootnoteDefinitionsToBottom(doc);
        const lines = out.split("\n");
        const proseLine = lines.findIndex((l) => l.startsWith("text[^"));
        // Characterization: the blank line left at the top is pinned as it is.
        expect(out).toEqual("\n---\ntext[^1]\n---\nmore\n\n[^1]: def");
        expect(readNote(lines).protectedLines[proseLine]).toBe(false);
    });

    it("the orphan rule and reindex keep the definition whose reference sits after a stranded '---'", () => {
        const doc = "[^9]: orphan\n\n---\ntext[^1]\n---\n\n[^1]: def";
        const out = reindexFootnotes(removeOrphanedFootnoteDefinitions(doc));
        // Characterization: the blank line left at the top is pinned as it is.
        expect(out).toEqual("\n---\ntext[^1]\n---\n\n[^1]: def");
    });

    it("the composed lint does not manufacture frontmatter either", () => {
        const doc = "[^1]: def\n\n---\ntext[^1]\n---\nmore";
        const out = lintFootnotes(doc);
        const lines = out.split("\n");
        const proseLine = lines.findIndex((l) => l.startsWith("text[^"));
        // Characterization: the blank line left at the top is pinned as it is.
        expect(out).toEqual("\n---\ntext[^1]\n---\nmore\n\n[^1]: def");
        expect(readNote(lines).protectedLines[proseLine]).toBe(false);
        expect(out).toContain("[^1]: def");
    });
});
