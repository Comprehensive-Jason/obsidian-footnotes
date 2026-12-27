import { describe, expect, it } from "vitest";

import { insertAutonumFootnote } from "../src/commands/insert-or-navigate-footnotes";
import { lintFootnotes, LintOptions } from "../src/linting/linter";

import { fakeEditor } from "./helpers/fake-editor";
import { fakePlugin } from "./helpers/fake-plugin";

// Checks lifted off two retired manual sheets, "Section heading already in
// the note" and "Divider heading already in the note" (prune of
// 2026-09-20). The user typed their own footnote section in the MIDDLE of a
// note, with a definition under it, prose after it, and a stray definition
// above it (issue #55, fixed 2026-08-05). The section is one heading line,
// or a pair: a "---" divider and a heading.
//
// A new footnote's definition joins the section instead of starting a
// second one at the end of the file, a blank line keeps the prose below out
// of the footnote, the lint pulls the stray definition DOWN under the
// heading and renumbers it on the way, and a second lint finds nothing left
// to do.

describe.each([
    ["one heading line", "# Footnotes"],
    ["a divider and a heading", "---\n## Footnotes"],
])("a section already in the middle of the note: %s", (_name, heading) => {
    const FIRST = "Insert into this sentence for the insertion checks.";
    const EXISTING = "[^1]: an existing definition under the user's own heading";
    const prose = (stray: number) =>
        `Prose after the section, so the heading is not at the end of the note. A reference to the existing footnote[^1] keeps it alive, and a stray reference here[^${stray}] has its definition above the heading.`;
    const NOTE = [FIRST, "", "[^9]: nine", "", ...heading.split("\n"), "", EXISTING, "", prose(9)];

    /** the sheet's "all lint rules ON", as the pure linter's options */
    const ALL_RULES_ON: LintOptions = {
        sectionHeading: heading,
        fixPunctuation: true,
        fixLazyDefinitions: true,
        moveDefinitionsToBottom: true,
        reindex: true,
        reindexOptions: { renumberNamedFootnotes: true },
        removeOrphanedReferences: true,
        removeOrphanedDefinitions: true,
        mergeDuplicateDefinitions: true,
        applyNotePrefix: false,
    };

    it("a new definition joins the section, and the prose below keeps its blank line", async () => {
        const doc = fakeEditor(NOTE, {
            cursor: { line: 0, ch: "Insert into this".length },
            edits: true,
            wholeDoc: true,
        });
        await insertAutonumFootnote(
            fakePlugin({ enableFootnoteSectionHeading: true, footnoteSectionHeading: heading, enableRemoveBlankLastLines: true }, doc),
        );
        // no second section was added anywhere, least of all at the end
        expect(doc.lines).toEqual([
            "Insert into this[^10] sentence for the insertion checks.",
            "",
            "[^9]: nine",
            "",
            ...heading.split("\n"),
            "",
            EXISTING,
            "[^10]: ",
            "",
            prose(9),
        ]);
    });

    it("the lint moves the stray definition down under the heading and renumbers it, and a second lint changes nothing", () => {
        const once = lintFootnotes(NOTE.join("\n"), ALL_RULES_ON);
        expect(once.split("\n")).toEqual([FIRST, "", ...heading.split("\n"), "", EXISTING, "[^2]: nine", "", prose(2)]);
        expect(lintFootnotes(once, ALL_RULES_ON)).toBe(once);
    });
});
