import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { PartOfListNotice, PartOfQuoteNotice, SelectionFormattingNotice } from "../../src/commands/selection-footnote";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bugs found by the second Gemini Neon review of 2026-12-24.
//
// - A selection that starts in a quote inside a list item and runs on into
//   the item kept the item's own indent on the later lines. In an item
//   whose text begins four columns in, a code block then showed its fences
//   as text, and a paragraph was refused. In beta.11 too.
// - Items of a quoted list moved out, and the empty line of a quote inside
//   the last of them was deleted, or went to the item above. New since the
//   rulings of 2026-12-24.
// - A few words of a task selected from its checkbox took the box into the
//   footnote, and the task became a plain bullet. In beta.11 too.
// - Text of a quote selected with the first part of a quote inside it cut
//   that inner quote, though the same lines from the left margin, or with a
//   heading first, were refused. In beta.11 too.
//
// A third look found two more, both in beta.11 too: the first of these when
// the selection starts on a line of the item typed at the left margin (a
// "lazy" line, which Obsidian still counts as the item's), and a selection
// of the checkbox alone, or from its middle, which took the box away.

type Pos = [line: number, ch: number];

beforeEach(resetNotices);

async function convert(lines: string[], from: Pos, to: Pos) {
    const head = { line: to[0], ch: to[1] };
    const doc = fakeEditor([...lines], { cursor: head, selection: { anchor: { line: from[0], ch: from[1] }, head }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: false }, doc));
    return doc.lines.map((line) => line.trimEnd());
}

const F = "```";

describe("from a quote inside an item into the rest of the item", () => {
    it.each<[string, string[], Pos, Pos, string[]]>([
        ["a code block", ["10. item", "    > Quote 1.", "", "    " + F, "      code", "    " + F], [1, 6], [5, 7], ["10. item", "    > [^1]", "", "[^1]: Quote 1.", "", "    " + F, "      code", "    " + F]],
        ["a code block in a nested item", ["- outer", "  - inner", "    > Quote 1.", "", "    " + F, "    code", "    " + F], [2, 6], [6, 7], ["- outer", "  - inner", "    > [^1]", "", "[^1]: Quote 1.", "", "    " + F, "    code", "    " + F]],
        ["a paragraph", ["10. item", "    > Quote 1.", "", "    After quote."], [1, 6], [3, 16], ["10. item", "    > [^1]", "", "[^1]: Quote 1.", "", "    After quote."]],
        ["another quote", ["10. item", "    > Quote 1.", "", "    > Quote 2."], [1, 6], [3, 14], ["10. item", "    > [^1]", "", "[^1]: Quote 1.", "", "    > Quote 2."]],
        ["a list", ["- item", "  > Quote 1.", "", "  - a", "  - b"], [1, 4], [4, 5], ["- item", "  > [^1]", "", "[^1]: Quote 1.", "", "    - a", "    - b"]],
        ["a quote on the bullet's line", ["10. > Quote 1.", "", "    After."], [0, 6], [2, 10], ["10. > [^1]", "", "[^1]: Quote 1.", "", "    After."]],
        ["from a lazy line of the quote, a code block", ["10. item", "    > Quote 1.", "lazy line", "", "    " + F, "    code", "    " + F], [2, 0], [6, 7], ["10. item", "    > Quote 1.", "[^1]", "", "[^1]: lazy line", "", "    " + F, "    code", "    " + F]],
        ["from a lazy line of the quote, a paragraph", ["10. item", "    > Quote 1.", "lazy line", "", "    After."], [2, 0], [4, 10], ["10. item", "    > Quote 1.", "[^1]", "", "[^1]: lazy line", "", "    After."]],
        ["from a lazy line of the item, a code block", ["10. item", "lazy line", "", "    " + F, "    code", "    " + F], [1, 0], [5, 7], ["10. item", "[^1]", "", "[^1]: lazy line", "", "    " + F, "    code", "    " + F]],
        ["from a lazy line in nested items, back to the outer one", ["- outer", "  1. inner", "lazy line", "", "  " + F, "  code", "  " + F], [2, 0], [6, 5], ["- outer", "  1. inner", "[^1]", "", "[^1]: lazy line", "", "    " + F, "    code", "    " + F]],
        ["in a quote", ["> 10. item", ">     > Quote 1.", ">", ">     After."], [1, 8], [3, 12], ["> 10. item", ">     > [^1]", "", "[^1]: Quote 1.", "", "    After."]],
    ])("%s loses the item's indent", async (_, lines, from, to, after) => {
        expect(await convert(lines, from, to)).toEqual(after);
        expect(messages()).toEqual([]);
    });
});

describe("items whose inner quote ends in an empty line that is not selected", () => {
    it.each<[string, string[]]>([
        ["another item below", ["> - item 1", "> - item 2", ">   > inner quote", ">   >", "> - item 3"]],
        ["nothing below", ["> - item 1", "> - item 2", ">   > inner quote", ">   >"]],
    ])("%s: refused", async (_, lines) => {
        expect(await convert(lines, [1, 2], [2, 17])).toEqual(lines);
        expect(messages()).toEqual([PartOfListNotice]);
    });

    it("selected with that line, the item moves", async () => {
        const lines = ["> - item 1", "> - item 2", ">   > inner quote", ">   >", "> - item 3"];
        expect(await convert(lines, [1, 2], [3, 5])).toEqual(["> - item 1[^1]", "> - item 3", "", "[^1]: - item 2", "      > inner quote", "      >"]);
    });
});

describe("a task selected from its checkbox through some of its words", () => {
    it.each<[string, string[], Pos, Pos, string]>([
        ["on its own", ["- [ ] first second"], [0, 2], [0, 11], "- [ ] [^1] second"],
        ["in a quote", ["> - [x] first second"], [0, 4], [0, 13], "> - [x] [^1] second"],
    ])("%s keeps its box", async (_, lines, from, to, after) => {
        expect(await convert(lines, from, to)).toEqual([after, "", "[^1]: first"]);
    });
});

describe("a task's checkbox without its text", () => {
    it.each<[string, string, number, number]>([
        ["the box", "- [ ] first second", 2, 5],
        ["a ticked box in a quote", "> 1. [x] first second", 5, 8],
        ["the end of the box", "- [x] first second", 4, 5],
        ["from inside the box into the text", "- [x] first second", 3, 11],
    ])("%s: refused", async (_, line, from, to) => {
        expect(await convert([line], [0, from], [0, to])).toEqual([line]);
        expect(messages()).toEqual([SelectionFormattingNotice]);
    });
});

describe("text of a quote with the first part of a quote inside it", () => {
    it.each<[string, string[], Pos, Pos]>([
        ["a paragraph first", ["> Para 1", ">", "> > inner 1", "> >", "> > inner 2"], [0, 2], [2, 11]],
        ["a heading first", ["> ## Head", ">", "> > inner 1", "> >", "> > inner 2"], [0, 2], [2, 11]],
        ["in an item", ["- Para 1", "", "  > inner 1", "  >", "  > inner 2"], [0, 2], [2, 11]],
        ["the last words first", ["> Para 1", ">", "> > inner 1", "> >", "> > inner 2"], [0, 7], [2, 11]],
    ])("%s: refused", async (_, lines, from, to) => {
        expect(await convert(lines, from, to)).toEqual(lines);
        expect(messages()).toEqual([PartOfQuoteNotice]);
    });
});
