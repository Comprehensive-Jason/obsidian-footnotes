import { describe, expect, it } from "vitest";

import {
    orphanedFootnoteDefinitionNames,
    removeOrphanedFootnoteDefinitions,
} from "../src/linting/rules/remove-orphaned-definitions";
import {
    orphanedFootnoteReferenceNames,
    removeOrphanedFootnoteReferences,
} from "../src/linting/rules/remove-orphaned-references";
import { lintFootnotes } from "../src/linting/linter";
import { reindexFootnotes } from "../src/linting/rules/re-index-footnotes";

// Promoted from a parallel review's scratch probes (2026-08-10): the
// probes found the orphan rules discovering definitions at column 0 only,
// while C22 made blockquoted/callout
// definitions ("> [^x]: …") live everywhere else (listed, navigable,
// punctuation-safe, and they keep their references alive in the orphan-
// REFERENCES rule via definitionLabelIn).

describe("blockquoted orphan definitions vs the new orphan rules", () => {
    it("the alert lists a blockquoted orphan definition (never-silent invariant)", () => {
        // "> [^9]: stray" is a live definition (C22) nothing references.
        // Toggle OFF → the alert should name it; expect ["9"].
        expect(orphanedFootnoteDefinitionNames("para.\n\n> [^9]: stray")).toEqual(["9"]);
    });

    it("a blockquoted duplicate's label does not count as a reference, so the pair is an orphan", () => {
        // two live definitions of "1", zero references anywhere - both orphan.
        const doc = "para.\n\n[^1]: stray\n> [^1]: quoted dup";
        expect(orphanedFootnoteDefinitionNames(doc)).toEqual(["1"]);
    });

    it("the delete toggle removes that pair whole", () => {
        const doc = "para.\n\n[^1]: stray\n> [^1]: quoted dup";
        expect(removeOrphanedFootnoteDefinitions(doc)).toBe("para.");
    });

    it("a blockquoted definition keeps its references alive (C22)", () => {
        const doc = "> quoted[^1]\n>\n> [^1]: def\n\nplain[^1] too";
        expect(removeOrphanedFootnoteReferences(doc)).toBe(doc);
        expect(orphanedFootnoteReferenceNames(doc)).toEqual([]);
    });

    it("reindex renames a blockquoted label consistently with its reference", () => {
        expect(reindexFootnotes("text[^5]\n\n> [^5]: five")).toBe(
            "text[^1]\n\n> [^1]: five",
        );
    });

    it("the full lint removes only the unreferenced definition of a callout", () => {
        const doc = "text[^1] more\n\n> [!note]- Footnotes\n> [^1]: one\n> [^2]: two";
        const out = lintFootnotes(doc, {
            removeOrphanedDefinitions: true,
            reindex: false,
            fixPunctuation: false,
            moveDefinitionsToBottom: false,
        });
        // nothing references "[^2]"
        expect(out).toBe("text[^1] more\n\n> [!note]- Footnotes\n> [^1]: one");
    });
});
