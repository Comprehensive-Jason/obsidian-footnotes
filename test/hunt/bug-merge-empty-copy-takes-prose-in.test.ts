import { describe, expect, it } from "vitest";

import { deleteFootnoteEverywhere } from "../../src/commands/delete-footnote";
import { judgeEdit } from "../../src/editor/result-gate";
import { lintFootnotes } from "../../src/linting/linter";
import { mergeDuplicateFootnoteDefinitions } from "../../src/linting/rules/merge-duplicate-definitions";
import { readNote } from "../../src/parsing/note-reading";

// BUG (data loss): with Merge duplicate definitions on, a second "[^1]:"
// with nothing after it is taken out from between the first copy and the
// paragraph under it, and the paragraph becomes part of the footnote.
//
// What the user sees: "[^1]: Smith", "[^1]:", and "Last paragraph." on three
// lines, where the paragraph is ordinary text. After the lint the paragraph
// has left the page and reads as the end of footnote 1, and Delete footnote
// everywhere then deletes it with the footnote.
//
// Cause: the merge put a blank line under the first copy only when it added
// text to it. An empty copy adds none, so the line that was under the empty
// copy moved up against the first one, whose text it carries on. The result
// gate, which checks what every edit does to the rest of the note, let a
// merged footnote hold any lines at all.
//
// Source of the expected values: docs/obsidian-reading-rules.md, rules E1
// and E2 (a label with nothing after it does not take the next line), and
// ADR 0003 (an edit leaves the text it was not asked about reading as it
// did).
//
// Severity: high. Review of 2026-12-24, seen in real Obsidian. The other
// half, an empty first copy, is bug-merge-under-empty-label.

const holder = (note: string, line: string) => {
    const lines = note.split("\n");
    return readNote(lines).definitionAt(lines.indexOf(line))?.name ?? null;
};
const note = "See.[^1]\n\n[^1]: Smith\n[^1]:\nLast paragraph.";

describe("bug: merging an empty copy pulls the paragraph under it into the footnote", () => {
    it("control: before the merge the paragraph is outside every definition", () => {
        expect(holder(note, "Last paragraph.")).toBeNull();
    });

    it("the paragraph stays a paragraph, under a blank line", () => {
        expect(mergeDuplicateFootnoteDefinitions(note)).toBe("See.[^1]\n\n[^1]: Smith\n\nLast paragraph.");
    });

    it("with several copies in a row, the last one empty", () => {
        expect(mergeDuplicateFootnoteDefinitions("See.[^1]\n\n[^1]: Smith\n[^1]: Jones\n[^1]:\nLast paragraph.")).toBe(
            "See.[^1]\n\n[^1]: Smith\n    Jones\n\nLast paragraph.",
        );
    });

    it("through the whole lint, and Delete footnote everywhere leaves the paragraph alone", () => {
        const after = lintFootnotes(note, { mergeDuplicateDefinitions: true });
        expect(holder(after, "Last paragraph.")).toBeNull();
        const deletion = deleteFootnoteEverywhere(after, "1");
        expect(deletion.kind).toBe("deleted");
        if (deletion.kind === "deleted") expect(deletion.markdown).toContain("Last paragraph.");
    });

    it("the result gate refuses a merge that takes in a line no copy held", () => {
        const lines = note.split("\n");
        expect(judgeEdit(lines, ["See.[^1]", "", "[^1]: Smith", "Last paragraph."], { merged: ["1"] }).pass).toBe(false);
        expect(judgeEdit(lines, ["See.[^1]", "", "[^1]: Smith", "", "Last paragraph."], { merged: ["1"] }).pass).toBe(true);
    });
});

describe("controls: no blank line where none is needed", () => {
    it("an empty copy with a blank line under it", () => {
        expect(mergeDuplicateFootnoteDefinitions("See.[^1]\n\n[^1]: Smith\n[^1]:\n\nLast paragraph.")).toBe("See.[^1]\n\n[^1]: Smith\n\nLast paragraph.");
    });

    it("an empty copy with another definition under it", () => {
        expect(mergeDuplicateFootnoteDefinitions("See.[^1][^2]\n\n[^1]: Smith\n[^1]:\n[^2]: Jones")).toBe("See.[^1][^2]\n\n[^1]: Smith\n[^2]: Jones");
    });
});
