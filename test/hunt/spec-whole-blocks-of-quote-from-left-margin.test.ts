import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { PartOfListNotice, PartOfQuoteNotice } from "../../src/commands/selection-footnote";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Rulings (Jason, 2026-12-24), two of them.
//
// (1) A selection from the left margin that takes complete blocks of a
// quote, but not the whole quote, converts like the same selection started
// after the ">" marks: the quote stays and holds the reference. It was
// refused under ruling Q33 (2026-10-09), which still holds for part of a
// paragraph. One heading or one inner quote selected this way did convert,
// but left "[^1]" with no ">" in front. Obsidian still draws that inside the
// quote, though the text no longer says so.
//
// (2) The last items of a list with a whole table under them are part of a
// list, and refused as that. Outside a quote they converted, and in one the
// notice said the selection cut through a table.

const table = ["| a | b |", "| - | - |", "| 1 | 2 |"];
const tableBody = ["[^1]: | a | b |", "    | - | - |", "    | 1 | 2 |"];
const quoted = (lines: string[], mark = "> ") => lines.map((line) => (mark + line).trimEnd());

beforeEach(resetNotices);

/** Selects from the left margin of line `first` to the end of line `last` and presses the numbered key. */
async function select(lines: string[], first: number, last: number, heading: boolean) {
    const to = { line: last, ch: lines[last].length };
    const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: { line: first, ch: 0 }, head: to }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: heading }, doc));
    return doc.lines;
}

describe.each([true, false])("whole blocks of a quote from the left margin, with the section heading setting %s", (heading) => {
    const section = heading ? ["# Footnotes", ""] : [];

    it.each<[string, string[], string[]]>([
        ["a table", table, tableBody],
        ["a list", ["- one", "- two"], ["[^1]: - one", "    - two"]],
        ["code", ["```", "> c", "```"], ["[^1]: ", "    ```", "    > c", "    ```"]],
        ["a paragraph", ["One", "two."], ["[^1]: One", "    two."]],
        ["two paragraphs", ["One.", "", "Two."], ["[^1]: One.", "    ", "    Two."]],
        ["a heading and its text", ["## Head", "Body."], ["[^1]: ## Head", "    Body."]],
        ["one heading", ["## Head"], ["[^1]: ## Head"]],
        ["an inner quote", ["> One.", "> Two."], ["[^1]: > One.", "    > Two."]],
    ])("%s converts, and the quote goes on around it", async (name, block, definition) => {
        const last = block.length + 1;
        for (const mark of ["> ", "> > ", "  > "]) {
            const item = mark.startsWith(" ") ? ["- Item.", ""] : [];
            const lines = [...item, ...quoted(["Intro.", "", ...block, "", "End."], mark)];
            const after = await select(lines, item.length + 2, item.length + last, heading);
            // inside an item, a list hands its reference to the paragraph
            // that introduces it (ruling of 2026-10-17)
            if (name === "a list" && item.length > 0) {
                expect(after).toEqual([...item, ...quoted(["Intro.[^1]", "", "End."], mark), "", ...section, ...definition]);
                continue;
            }
            expect(after).toEqual([...item, ...quoted(["Intro.", "", "[^1]", "", "End."], mark), "", ...section, ...definition]);
        }
    });

    // Both found by the Gemini Neon review of 2026-12-24.
    it("a whole callout inside the quote converts", async () => {
        const after = await select(quoted(["Intro.", "", "> [!tip] Inner", "> Body.", "", "End."]), 2, 3, heading);
        expect(after).toEqual([...quoted(["Intro.", "", "[^1]", "", "End."]), "", ...section, "[^1]: > [!tip] Inner", "    > Body."]);
    });

    it.each<[string, string[], number, number, string[], string[]]>([
        ["an inner quote to the outer one's text, another inner quote below", ["> > inner 1", ">", "> outer 2", "> > inner 3"], 0, 2, ["> [^1]", "> > inner 3"], ["[^1]: > inner 1", "    ", "    outer 2"]],
        ["an inner quote's last paragraph to the outer one's text", ["> > inner 0", "> >", "> > inner 1", ">", "> outer"], 2, 4, ["> > inner 0", "> >", "> [^1]"], ["[^1]: > inner 1", "    ", "    outer"]],
    ])("%s: the outer quote's marks stay", async (_, lines, first, last, left, definition) => {
        expect(await select(lines, first, last, heading)).toEqual([...left, "", ...section, ...definition]);
    });

    it("a callout's whole body converts, and its title stays", async () => {
        const after = await select(["> [!note] Title", "> One.", "> Two."], 1, 2, heading);
        expect(after).toEqual(["> [!note] Title", "> [^1]", "", ...section, "[^1]: One.", "    Two."]);
    });

    it("the last items of a quoted list move, as they do from after the marks", async () => {
        const after = await select(quoted(["- one", "- two", "- three", "", "End."]), 1, 2, heading);
        expect(after).toEqual([...quoted(["- one[^1]", "", "End."]), "", ...section, "[^1]: - two", "    - three"]);
    });

    it("a whole quote in an item goes with its marks, though the next item holds a quote too", async () => {
        const after = await select(["- Item.", "  > One.", "  > Two.", "- > Other."], 1, 2, heading);
        expect(after).toEqual(["- Item.", "  [^1]", "- > Other.", "", ...section, "[^1]: > One.", "    > Two."]);
    });

    it.each<[string, string[], number, number, string]>([
        ["the start of a paragraph", quoted(["One", "two", "three"]), 0, 1, PartOfQuoteNotice],
        ["the end of a paragraph", quoted(["One", "two", "three"]), 1, 2, PartOfQuoteNotice],
        ["a paragraph and the start of the next", quoted(["One", "two", "", "Three", "four"]), 0, 3, PartOfQuoteNotice],
        ["an inner quote and the start of the outer quote's next paragraph", quoted(["Intro.", "", "> Inner.", "> more", "", "One", "two."]), 2, 5, PartOfQuoteNotice],
        ["code without its closing fence", quoted(["Intro.", "", "```", "c", "```"]), 2, 3, PartOfQuoteNotice],
        ["a callout's title with some of what it holds", quoted(["[!note] Title", "One.", "", "Two."]), 0, 1, PartOfQuoteNotice],
        ["the last items of a list and a table", ["- one", "- two", "- three", "", ...table], 1, 6, PartOfListNotice],
        ["the same in a quote", quoted(["- one", "- two", "- three", "", ...table]), 1, 6, PartOfListNotice],
        ["a table and the first items of a list", [...table, "", "- one", "- two", "- three"], 0, 5, PartOfListNotice],
    ])("%s is refused", async (_, lines, first, last, notice) => {
        expect(await select(lines, first, last, heading)).toEqual(lines);
        expect(messages()).toEqual([notice]);
    });

    it("a whole list with a whole table under it converts, as before", async () => {
        const after = await select(["Intro.", "", "- one", "- two", "", ...table], 2, 7, heading);
        expect(after).toEqual(["Intro.", "", "[^1]", "", ...section, "[^1]: - one", "    - two", "    ", ...table.map((row) => `    ${row}`)]);
    });
});
