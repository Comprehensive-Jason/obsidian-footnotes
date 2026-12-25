import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { TableSelectionNotice } from "../../src/commands/selection-footnote";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bug (text lost), found by the Gemini Neon review of 2026-12-24. A table
// right after a list number, selected from the middle of the number ("0."
// of "10."), counted as a whole table: the line was cleared from its start,
// and the "1" was in neither the note nor the footnote. From a task box the
// bullet went the same way, and the table stopped being one.
//
// With some of the marks in front of it selected, a whole table took the
// marks before the selection along too: "> [^1]" lost its ">", and in a
// list item the reference left the item (that one in beta.11 too).

const table = ["| a | b |", "| - | - |", "| 1 | 2 |"];
const under = (first: string, rest: string) => table.map((row, i) => (i === 0 ? first : rest) + row);
const inFootnote = (mark: string) => table.map((row, i) => (i === 0 ? "[^1]: " : "    ") + mark + row);

beforeEach(resetNotices);

async function convert(lines: string[], line: number, ch: number, last: number) {
    const head = { line: last, ch: lines[last].length };
    const doc = fakeEditor([...lines], { cursor: head, selection: { anchor: { line, ch }, head }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: false, expandSelectionToWholeWords: false }, doc));
    return doc.lines;
}

describe("a whole table selected with some of what stands in front of it", () => {
    it.each<[string, string[], number]>([
        ["from inside a list number", under("10. ", "    "), 1],
        ["from the dot of a list number", under("10. ", "    "), 2],
        ["from inside a task's box", under("- [ ] ", "  "), 4],
    ])("%s: refused", async (_, lines, ch) => {
        expect(await convert(lines, 0, ch, 2)).toEqual(lines);
        expect(messages()).toEqual([TableSelectionNotice]);
    });

    it("from a task's box: the box stays with its bullet", async () => {
        expect(await convert(under("- [ ] ", "  "), 0, 2, 2)).toEqual(["- [ ] [^1]", "", ...inFootnote("")]);
        expect(await convert(["- [x] Task", "  goes on"], 0, 2, 1)).toEqual(["- [x] [^1]", "", "[^1]: Task", "    goes on"]);
    });

    it.each<[string, string[], number, number, string[]]>([
        ["an inner quote's table, from the inner mark", ["> Intro.", ">", ...under("> > ", "> > "), ">", "> End."], 2, 2, ["> Intro.", ">", "> [^1]", ">", "> End."]],
        ["a quoted table in an item, from its mark", ["- Item.", "", ...under("  > ", "  > ")], 2, 2, ["- Item.", "", "  [^1]"]],
        ["the same from the left margin", ["- Item.", "", ...under("  > ", "  > ")], 2, 0, ["- Item.", "", "  [^1]"]],
        ["a quoted table indented by itself", ["Intro.", "", ...under("  > ", "  > ")], 2, 0, ["Intro.", "", "[^1]"]],
    ])("%s: what stands in front of the selection stays", async (_, lines, line, ch, left) => {
        expect(await convert(lines, line, ch, line + 2)).toEqual([...left, "", ...inFootnote("> ")]);
    });
});
