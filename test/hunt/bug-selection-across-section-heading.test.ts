import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";

import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { SelectionFormattingNotice } from "../../src/commands/selection-footnote";
import { readNote } from "../../src/parsing/note-reading";

// BUG (command-press property, the day the generator learned to emit a
// "# Footnotes" line, 2026-09-09): with the section-heading setting ON, a
// selection that overlaps the existing "# Footnotes" heading was converted
// with the definition slotted UNDER that heading - a position inside the
// very span the same transaction replaces. The definition landed in the
// middle of the conversion and the paragraph's tail ("orem ipsum ...") was
// glued to it as a lazy continuation. buildDefinitionAppend now takes the
// selection span to avoid: a heading the selection swallows is no slot,
// and the unclosed-region walk-up never stops inside the span either.
//
// The first version of this test selected through the paragraph's first
// letter only, "Footnotes" to "L", which left "# [^1]orem ipsum ...": the
// paragraph had become a heading. With the setting off that selection was
// always refused, and since 2026-12-24 it is with the setting on too (pin
// bug-selection-of-quoted-code-carries-quote-markers). So the test now
// selects through the paragraph's end, and the old selection is pinned as
// refused.

const lines = ["^[an inline note]", "", "# Footnotes", "", "Lorem ipsum dolor sit amet, consectetur adipiscing elit."];

/** Selects from the start of the heading's text to column `ch` of the paragraph, presses the numbered key, and returns the note after. */
async function convertTo(ch: number): Promise<string[]> {
    const doc = fakeEditor([...lines], {
        cursor: { line: 2, ch: 1 },
        selection: { anchor: { line: 2, ch: 1 }, head: { line: 4, ch } },
        edits: true,
        wholeDoc: true,
    });
    await insertAutonumFootnote(
        fakePlugin(
            {
                insertAtEndOfWord: false,
                expandSelectionToWholeWords: false,
                enablePopupEditor: false,
                enableFootnotePrefix: false,
                enableFootnoteSectionHeading: true,
                footnoteSectionHeading: "# Footnotes",
                enableRemoveBlankLastLines: false,
            },
            doc,
        ),
    );
    return doc.lines;
}

describe("a selection that swallows the section heading", () => {
    beforeEach(resetNotices);

    it("appends the definition at the bottom instead of inside the selection", async () => {
        const after = await convertTo(lines[4].length);
        expect(messages()).toEqual([]);
        // a fresh heading is written above the definition, since the old one
        // is gone, and the definition holds the swallowed text
        expect(after).toEqual(["^[an inline note]", "", "# [^1]", "", "# Footnotes", "", "[^1]: Footnotes", "    ", `    ${lines[4]}`]);
        expect(readNote(after).blocks.find((b) => b.name === "1")).toMatchObject({ start: 6, end: 8 });
    });

    it("is refused when it would leave the rest of the paragraph as a heading", async () => {
        expect(await convertTo(1)).toEqual(lines);
        expect(messages()).toEqual([SelectionFormattingNotice]);
    });
});
